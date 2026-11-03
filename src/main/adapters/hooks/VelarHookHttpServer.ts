import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'

import type {
  VelarHookCommandResult,
  VelarHookEventQuery,
  VelarHookHttpEndpoint,
} from '@velaros/ipc'

import { isBlank, isEmpty, isNull, isPresent, isString, toOptional } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import type { SessionAccessApi } from '../../application/runtime/SessionAccess'
import {
  matchesHookSecret,
  parseHookKinds,
  parseHookNumber,
  shouldRelayHookEvent,
} from '../../domain/rules/HooksHttp'
import type { SessionLease } from '../../domain/types/AccountTypes'
import { rejectedReasons } from '../../utils/async'

import type { VelarHookEndpointStoreApi } from './VelarHookEndpointStore'
import type { VelarHookRuntimeApi } from './VelarHookRuntime'

/** HTTP 只持有传输资源；命令、账号与成员寻址从组合根注入。 */
export interface VelarHookHttpServerOptions {
  runtime: Pick<VelarHookRuntimeApi, 'listEvents' | 'subscribe'>
  executeCommand(command: unknown): Promise<VelarHookCommandResult>
  port?: number
  token: string
  sessionAccess: Pick<SessionAccessApi, 'createLease'>
  resolveSessionId(rawSessionId: string): Promise<{ sessionId: string; found: boolean }>
  endpointStore: VelarHookEndpointStoreApi
}

/** 本机入口的启动、账号连接撤销及停止回执。 */
export interface VelarHookHttpServerApi {
  start(): Promise<VelarHookHttpEndpoint>
  revokeAuthenticatedConnections(): void
  stop(): Promise<void>
}

const StreamHeartbeatIntervalMs = 10_000
const MaxRequestBodyBytes = 1024 * 1024

export class VelarHookHttpServer implements VelarHookHttpServerApi {
  private server: Nullable<Server> = null
  private endpoint: Nullable<VelarHookHttpEndpoint> = null
  private starting: Nullable<Promise<VelarHookHttpEndpoint>> = null
  private stopping: Nullable<Promise<void>> = null
  private controller: Nullable<AbortController> = null
  private readonly sockets = new Set<Socket>()
  private readonly authenticatedSockets = new Set<Socket>()
  private readonly streams = new Map<ServerResponse, () => void>()

  constructor(private readonly options: VelarHookHttpServerOptions) {
    if (!options.token.trim()) {
      throw new AppError('VALIDATION', 'Velar hook HTTP token is required.')
    }
  }

  public start(): Promise<VelarHookHttpEndpoint> {
    if (this.stopping) return this.stopping.then(() => this.start())
    if (this.starting) return this.starting
    if (this.endpoint) return Promise.resolve({ ...this.endpoint })
    const controller = new AbortController()
    this.controller = controller
    const starting = this.open(controller.signal).finally(() => {
      if (this.starting === starting) this.starting = null
    })
    this.starting = starting
    return starting
  }

  public stop(): Promise<void> {
    if (this.stopping) return this.stopping
    this.controller?.abort(new AppError('CANCELLED', 'Hook HTTP server stopped.'))
    this.endpoint = null
    this.revokeAuthenticatedConnections()
    for (const socket of this.sockets) socket.destroy()
    const stopping = this.finishStop().finally(() => {
      if (this.stopping === stopping) this.stopping = null
    })
    this.stopping = stopping
    return stopping
  }

  private async open(signal: AbortSignal): Promise<VelarHookHttpEndpoint> {
    const server = createServer((request, response) => {
      void this.handle(request, response, signal)
    })
    this.server = server
    let publishing = false
    server.on('connection', (socket) => {
      if (signal.aborted) {
        socket.destroy()
        return
      }
      this.sockets.add(socket)
      socket.once('close', () => {
        this.sockets.delete(socket)
        this.authenticatedSockets.delete(socket)
      })
    })
    try {
      await new Promise<void>((resolve, reject) => {
        const failed = (error: Error): void => {
          server.removeListener('listening', ready)
          reject(error)
        }
        const ready = (): void => {
          server.removeListener('error', failed)
          resolve()
        }
        server.once('error', failed)
        server.once('listening', ready)
        server.listen(this.options.port ?? 0, '127.0.0.1')
      })
      signal.throwIfAborted()
      const address = server.address() as AddressInfo
      const endpoint = {
        host: address.address,
        port: address.port,
        url: `http://${address.address}:${address.port}`,
      }
      publishing = true
      await this.options.endpointStore.write({
        ...endpoint,
        token: this.options.token,
        updatedAt: Date.now(),
      })
      signal.throwIfAborted()
      this.endpoint = endpoint
      return { ...endpoint }
    } catch (error) {
      const cleanup = await Promise.allSettled([
        this.closeServer(server),
        publishing ? this.options.endpointStore.remove() : Promise.resolve(),
      ])
      if (this.server === server) this.server = null
      const failures = rejectedReasons(cleanup)
      if (!isEmpty(failures))
        throw new AggregateError([error, ...failures], 'Hook HTTP startup cleanup failed.')
      throw error
    }
  }

  private async finishStop(): Promise<void> {
    // 写凭据尚未完成时，先收取启动结果，再移除文件，避免迟到写入重新发布端点。
    if (this.starting) await Promise.allSettled([this.starting])
    const server = this.server
    this.server = null
    const results = await Promise.allSettled([
      server ? this.closeServer(server) : Promise.resolve(),
      this.options.endpointStore.remove(),
    ])
    const failures = rejectedReasons(results)
    if (!isEmpty(failures)) throw new AggregateError(failures, 'Hook HTTP shutdown failed.')
  }

  private closeServer(server: Server): Promise<void> {
    for (const socket of this.sockets) socket.destroy()
    return new Promise((resolve, reject) => {
      server.close((error) => {
        if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING')
          reject(error)
        else resolve()
      })
    })
  }

  /** 撤销当前账号的连接与订阅；本机监听继续服务后续请求。 */
  public revokeAuthenticatedConnections(): void {
    const event = `data: ${JSON.stringify({
      type: 'auth_required',
      at: Date.now(),
      code: 'LOGIN_REQUIRED',
      message: '请先登录 VelarOS 后再使用 Hooks。',
    })}\n\n`
    const streamSockets = new Set<Socket>()
    for (const [response, cleanup] of this.streams) {
      cleanup()
      if (response.writableEnded || response.destroyed) continue
      const socket = response.socket
      if (socket) streamSockets.add(socket)
      response.end(event, () => socket?.destroy())
    }
    for (const socket of this.authenticatedSockets) {
      if (!streamSockets.has(socket)) socket.destroy()
    }
    this.authenticatedSockets.clear()
  }

  private assertRequestActive(signal: AbortSignal, response: ServerResponse): void {
    signal.throwIfAborted()
    if (response.destroyed || response.writableEnded) {
      throw new AppError('CANCELLED', 'Hook HTTP request closed.')
    }
    if (!this.endpoint) throw new AppError('CANCELLED', 'Hook HTTP server is starting.')
  }

  private async handle(
    request: IncomingMessage,
    response: ServerResponse,
    signal: AbortSignal
  ): Promise<void> {
    try {
      this.assertRequestActive(signal, response)
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      // 本机来源门禁必须最先跑：它挡的是浏览器，而不是网络。
      if (!this.isLocalOriginRequest(request)) {
        this.writeJson(response, 403, { ok: false, error: 'forbidden_origin' })
        return
      }

      if (!this.isAuthorized(request)) {
        this.writeJson(response, 401, { ok: false, error: 'unauthorized' })
        return
      }

      // 健康检查同样要 token：本地服务不需要匿名探活，唯一消费者是手里有 token 的自家 CLI；
      // 匿名 /health 等于给任意网页一个"这台机器装了 VelarOS"的探针。
      if (request.method === 'GET' && url.pathname === '/v1/hooks/health') {
        this.writeJson(response, 200, { ok: true })
        return
      }

      // 命令已通过本机来源和凭据校验；账号准入由网关按命令种类决定。
      if (request.method === 'POST' && url.pathname === '/v1/hooks/commands') {
        this.authenticatedSockets.add(request.socket)
        const command = await this.readJson(request)
        this.assertRequestActive(signal, response)
        this.writeJson(response, 200, await this.options.executeCommand(command))
        return
      }

      // 其余路径：Cloud 登录门禁必须早于 query/session 解析，外部操作码不会穿透到内部。
      const authorization = this.options.sessionAccess.createLease()
      this.authenticatedSockets.add(request.socket)

      if (request.method === 'GET' && url.pathname === '/v1/hooks/events') {
        const query = await this.parseEventQuery(url)
        this.assertRequestActive(signal, response)
        authorization.assertCurrent()
        this.writeJson(response, 200, this.options.runtime.listEvents(query))
        return
      }

      if (request.method === 'GET' && url.pathname === '/v1/hooks/stream') {
        await this.handleStream(response, url, authorization, signal)
        return
      }

      this.writeJson(response, 404, { ok: false, error: 'not_found' })
    } catch (error) {
      if (error instanceof AppError && error.code === 'AUTH') {
        this.writeJson(response, 423, {
          ok: false,
          error: {
            code: 'LOGIN_REQUIRED',
            message: '请先登录 VelarOS 后再使用 Hooks。',
          },
        })
        return
      }
      this.writeJson(response, 400, {
        ok: false,
        error: AppError.getMessage(error),
      })
    }
  }

  /** 成员进度流持有自己的订阅与心跳，响应关闭和账号撤销都同步释放。 */
  private async handleStream(
    response: ServerResponse,
    url: URL,
    authorization: SessionLease,
    signal: AbortSignal
  ): Promise<void> {
    const rawSessionId = (
      url.searchParams.get('session') ??
      url.searchParams.get('sessionId') ??
      ''
    ).trim()
    if (!rawSessionId) {
      this.writeJson(response, 400, { ok: false, error: 'session is required' })
      return
    }
    const resolved = await this.options.resolveSessionId(rawSessionId)
    authorization.assertCurrent()
    this.assertRequestActive(signal, response)
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    const timers = new TimerScope({ name: 'HookHttpStream' })
    let lastActivityAt = Date.now()
    const send = (event: Record<string, unknown>): void => {
      if (!response.writableEnded && !response.destroyed) {
        response.write(`data: ${JSON.stringify(event)}\n\n`)
      }
    }
    const unsubscribe = this.options.runtime.subscribe((hookEvent) => {
      if (hookEvent.sessionId !== resolved.sessionId) return
      lastActivityAt = Date.now()
      if (!shouldRelayHookEvent(hookEvent)) return
      send({
        type: 'event',
        at: hookEvent.timestamp,
        sequence: hookEvent.sequence,
        hookKind: hookEvent.kind,
        sessionId: resolved.sessionId,
        payload: hookEvent.payload ?? {},
      })
    })
    const socket = response.socket
    const cleanup = (): void => {
      if (!this.streams.delete(response)) return
      timers.dispose()
      unsubscribe()
      response.removeListener('close', cleanup)
      response.removeListener('error', cleanup)
      socket?.removeListener('close', cleanup)
    }
    this.streams.set(response, cleanup)
    response.once('close', cleanup)
    response.once('error', cleanup)
    socket?.once('close', cleanup)
    timers.every(StreamHeartbeatIntervalMs, () => {
      send({ type: 'heartbeat', at: Date.now(), idleMs: Date.now() - lastActivityAt })
    })
    send({
      type: 'connected',
      at: Date.now(),
      sessionId: resolved.sessionId,
      found: resolved.found,
    })
  }

  /** 事件查询与命令共用成员寻址规则。 */
  private async parseEventQuery(url: URL): Promise<VelarHookEventQuery> {
    const rawSessionId = url.searchParams.get('sessionId')?.trim()
    const sessionId = rawSessionId
      ? (await this.options.resolveSessionId(rawSessionId)).sessionId
      : null
    return {
      afterSequence: parseHookNumber(url.searchParams.get('afterSequence')),
      limit: parseHookNumber(url.searchParams.get('limit')),
      sessionId: toOptional(sessionId),
      kinds: parseHookKinds(url.searchParams.get('kinds')),
    }
  }

  /**
   * 本机来源门禁（挡 DNS rebinding 与一切浏览器发起的请求）。
   *
   * - `Host` 必须是本服务实际监听的回环地址+端口：攻击者把 `evil.com` 重绑到 127.0.0.1 之后，
   *   页面请求仍然带着 `Host: evil.com:<port>`，在这里被拒；
   * - 带 `Origin` / `Sec-Fetch-Site` 的请求一律拒绝：浏览器一定会带其中之一，本地 CLI 一个都不带，
   *   所以这条零误伤地把整个浏览器面挡在外面。
   */
  private isLocalOriginRequest(request: IncomingMessage): boolean {
    if (isPresent(request.headers.origin)) return false
    if (isPresent(request.headers['sec-fetch-site'])) return false

    const host = request.headers.host?.trim().toLowerCase()
    if (!host) return false
    return this.getAllowedHosts().has(host)
  }

  /** 允许的 `Host` 取值：实际监听地址 + 回环别名，端口以实际绑定端口为准（port 0 时是内核分配值）。 */
  private getAllowedHosts(): Set<string> {
    const endpoint = this.endpoint
    if (!endpoint) return new Set()

    const port = endpoint.port
    const listenHost = endpoint.host.includes(':') ? `[${endpoint.host}]` : endpoint.host
    return new Set(
      [`${listenHost}:${port}`, `127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].map(
        (item) => item.toLowerCase()
      )
    )
  }

  /**
   * Bearer 或 `x-velar-hook-token` 任一命中即通过；两个候选都走定长比较，
   * 不再用 `===` 逐字节短路比较 token。
   */
  private isAuthorized(request: IncomingMessage): boolean {
    const authorization = request.headers.authorization
    const bearer = authorization?.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length)
      : null
    const headerToken = request.headers['x-velar-hook-token']
    const candidates = [bearer, isString(headerToken) ? headerToken : null]

    let authorized = false
    for (const candidate of candidates) {
      if (isNull(candidate)) continue
      if (matchesHookSecret(candidate, this.options.token)) authorized = true
    }
    return authorized
  }

  private async readJson(request: IncomingMessage): Promise<unknown> {
    let size = 0
    const chunks: Buffer[] = []
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > MaxRequestBodyBytes) {
        throw new AppError('VALIDATION', 'request body is too large')
      }
      chunks.push(buffer)
    }
    const body = Buffer.concat(chunks).toString('utf8')
    if (isBlank(body)) throw new AppError('VALIDATION', 'request body is empty')
    return JSON.parse(body)
  }

  private writeJson(response: ServerResponse, statusCode: number, body: unknown): void {
    if (response.writableEnded || response.destroyed) return
    if (response.headersSent) {
      response.end()
      return
    }
    response.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    response.end(JSON.stringify(body))
  }
}
