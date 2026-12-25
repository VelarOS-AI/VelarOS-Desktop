/** 供本机客户端调用的 MCP 入口。授权管理由可信桌面设置持有。 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

import type { PublicApiApplication, PublicApiGrantCatalog, PublicApiScope } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'

import type { PublicApiGrantStore } from '../../infrastructure/storage/PublicApiGrantStore'

import {
  type PublicApiProviderRegistry,
  type PublicApiMatch,
  type RegisteredPublicApiOperation,
} from './PublicApiCapabilities'

interface PublicApiServerOptions {
  grants: Pick<PublicApiGrantStore, 'authenticate'>
  registry: PublicApiProviderRegistry
  isFeatureEnabled(owner: string): boolean
  hasLocalPermission?(scope: PublicApiScope): boolean
  port?: number
}

const LoopbackHost = '127.0.0.1'
const DefaultPort = 48742
const HttpErrors = {
  400: 'invalid_request',
  401: 'invalid_token',
  403: 'forbidden',
  404: 'not_found',
  405: 'method_not_allowed',
  409: 'conflict',
  500: 'internal_error',
  503: 'unavailable',
} as const

export class PublicApiServer {
  private readonly log = Log.tag('PublicApiServer')
  private readonly lifecycle = createKeyedSerialQueue()
  private listener: Nullable<{ server: Server; authority: string }> = null
  private generation = 0

  public constructor(private readonly options: PublicApiServerOptions) {}

  public get endpoint(): Nullable<string> {
    return this.listener && this.isEnabled() ? `http://${this.listener.authority}` : null
  }

  /** 缺省关闭由宿主的实时开关决定。未启用时不占端口。 */
  public async start(): Promise<Nullable<string>> {
    if (!this.isEnabled()) {
      await this.stop()
      return null
    }
    const generation = this.generation
    return this.lifecycle.run('listener', async () => {
      if (generation !== this.generation || !this.isEnabled()) return null
      if (this.listener) return this.endpoint
      const server = createServer({ joinDuplicateHeaders: true }, (request, response) => {
        void this.handle(server, request, response)
      })
      try {
        await new Promise<void>((resolve, reject) => {
          server.once('error', reject)
          server.listen(this.options.port ?? DefaultPort, LoopbackHost, () => {
            server.off('error', reject)
            resolve()
          })
        })
        if (generation !== this.generation || !this.isEnabled()) return null
        const { port } = server.address() as AddressInfo
        const authority = `${LoopbackHost}:${port}`
        this.listener = { server, authority }
        return `http://${authority}`
      } finally {
        if (server.listening && this.listener?.server !== server) await closeListener(server)
      }
    })
  }

  public stop(): Promise<void> {
    // 同步撤下入口。已排队的启动和迟到的业务读取不能跨越这次关闭。
    ++this.generation
    const listener = this.listener
    this.listener = null
    return this.lifecycle.run('listener', async () => {
      if (listener) await closeListener(listener.server)
    })
  }

  private isEnabled(): boolean {
    return this.options.isFeatureEnabled('mcp-server')
  }

  private authenticate(server: Server, token: string): PublicApiApplication {
    if (this.listener?.server !== server || !this.isEnabled())
      throw new AppError('UNAVAILABLE', 'Public API is disabled.')
    const app = this.options.grants.authenticate(token)
    if (!app) throw new AppError('AUTH', 'A current application credential is required.')
    return app
  }

  public get catalog(): PublicApiGrantCatalog {
    return this.options.registry.catalog
  }

  private denial(
    app: PublicApiApplication,
    route: RegisteredPublicApiOperation
  ): Nullable<'forbidden' | 'feature_disabled'> {
    const { scope, feature } = route.capability
    if (!app.scopes.includes(scope) || this.options.hasLocalPermission?.(scope) === false)
      return 'forbidden'
    return this.options.isFeatureEnabled(feature) ? null : 'feature_disabled'
  }

  private requireAccess(app: PublicApiApplication, { route, resourceId }: PublicApiMatch): void {
    const reason = this.denial(app, route)
    if (reason)
      throw new AppError('FORBIDDEN', 'Public API operation denied.', undefined, { reason })
    if (
      resourceId !== undefined &&
      (!route.resource || !this.options.registry.allows(app, route.resource, resourceId))
    )
      throw new AppError('PERMISSION', 'Resource is outside the application grant.')
  }

  /** MCP 工具统一执行准入、写入提交点和回包前的权限复核。 */
  private async execute(
    authenticate: () => PublicApiApplication,
    match: PublicApiMatch,
    input: unknown
  ): Promise<unknown> {
    const { operation, resource } = match.route
    const recheck = () => {
      const current = authenticate()
      this.requireAccess(current, match)
      return current
    }
    recheck()
    const parsed = operation.input.safeParse(input)
    if (!parsed.success) throw new AppError('VALIDATION', 'Invalid operation input.')
    const reply = await operation.handle({ resourceId: match.resourceId, recheck }, parsed.data)
    const current = recheck()
    return reply?.({
      allows: (id) => !!resource && this.options.registry.allows(current, resource, id),
      discover: () =>
        this.options.registry.discover(current, (route) => !this.denial(current, route)),
    })
  }

  private async handle(
    server: Server,
    request: IncomingMessage,
    response: ServerResponse
  ): Promise<void> {
    try {
      if (
        request.socket.remoteAddress !== LoopbackHost ||
        request.headers.host !== this.listener?.authority ||
        request.headers.origin !== undefined ||
        request.headers['sec-fetch-site'] !== undefined
      )
        return writeError(response, 403)

      const token = /^Bearer ([^\s,]+)$/iu.exec(request.headers.authorization ?? '')?.[1] ?? ''
      this.authenticate(server, token)
      if (request.url !== '/mcp') return writeError(response, 404)
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST')
        return writeError(response, 405)
      }
      const data = await readPublicApiBody(request, response)
      const { handleMcpRequest } = await import('./McpEndpoint')
      const authenticate = () => this.authenticate(server, token)
      const result = await handleMcpRequest(request, data, {
        routes: () => {
          const current = authenticate()
          return this.options.registry.mcpRoutes().filter((route) => !this.denial(current, route))
        },
        invoke: (match, input) => this.execute(authenticate, match, input),
      })
      authenticate()
      response.statusCode = result.status
      response.setHeader('Cache-Control', 'no-store')
      response.setHeader('X-Content-Type-Options', 'nosniff')
      if (result.body) response.setHeader('Content-Type', 'application/json; charset=utf-8')
      response.end(result.body)
    } catch (error) {
      const status = errorStatus(error)
      if (status === 500) this.log.caught('Local public API request failed', error)
      writeError(response, status)
    }
  }
}

const MaximumJsonBytes = 64 * 1024
async function readPublicApiBody(
  request: IncomingMessage,
  response: ServerResponse
): Promise<unknown> {
  const length = request.headers['content-length'] ?? '0'
  if (
    request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
    Number(length) > MaximumJsonBytes
  ) {
    response.setHeader('Connection', 'close')
    throw new AppError('VALIDATION', 'Expected a bounded JSON body.')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.from(chunk)
    size += bytes.length
    if (size > MaximumJsonBytes) {
      response.setHeader('Connection', 'close')
      throw new AppError('VALIDATION', 'JSON request is too large.')
    }
    chunks.push(bytes)
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)))
  } catch {
    throw new AppError('VALIDATION', 'Invalid JSON body.')
  }
}

function closeListener(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()))
    server.closeAllConnections()
  })
}

function errorStatus(error: unknown): keyof typeof HttpErrors {
  if (!(error instanceof AppError)) return 500
  switch (error.code) {
    case 'AUTH':
      return 401
    case 'FORBIDDEN':
    case 'PERMISSION':
      return 403
    case 'VALIDATION':
      return 400
    case 'NOT_FOUND':
      return 404
    case 'CONFLICT':
      return 409
    case 'CLOSED':
    case 'UNAVAILABLE':
      return 503
    default:
      return 500
  }
}

function writeError(response: ServerResponse, status: keyof typeof HttpErrors): void {
  if (response.destroyed || response.writableEnded) return
  if (status === 401) response.setHeader('WWW-Authenticate', 'Bearer realm="VelarOS"')
  writeResponse(response, status, { error: HttpErrors[status] })
}

function writeResponse(response: ServerResponse, status: number, body?: unknown): void {
  if (response.destroyed || response.writableEnded) return
  response.statusCode = status
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  if (body !== undefined) response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.end(JSON.stringify(body))
}
