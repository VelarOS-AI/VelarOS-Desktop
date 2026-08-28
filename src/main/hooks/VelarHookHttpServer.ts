import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'

import { isBlank, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { VelarHookCommand } from '@velaros/ipc'
import {
  type VelarHookEventKind,
  type VelarHookEventQuery,
  type VelarHookHttpEndpoint,
} from '@velaros/ipc'

import type { CloudSessionAccess, CloudSessionLease } from '../account/CloudSessionAccess'
import { cloudSessionAccess } from '../account/CloudSessionAccess'

import type { VelarHookCommandGateway } from './VelarHookCommandGateway'
import type { VelarHookRuntime } from './VelarHookRuntime'

interface VelarHookHttpServerOptions {
  runtime: VelarHookRuntime
  gateway: VelarHookCommandGateway
  host?: string
  port?: number
  token: string
  sessionAccess?: Pick<CloudSessionAccess, 'createLease'>
  /** 把传入 id（folder 或成员 id）解析到成员会话 id，供 SSE 按成员过滤事件。省略则按原样匹配。 */
  resolveSessionId?: (rawSessionId: string) => Promise<{ sessionId: string; found: boolean }>
  endpointStore?: {
    write: (record: VelarHookHttpEndpoint & { token: string; updatedAt: number }) => Promise<void>
    remove: () => Promise<void>
  }
}

/** SSE 心跳间隔；即使无事件也让订阅方知道"还活着"+已空转多久（idleMs）。 */
const StreamHeartbeatIntervalMs = 10_000
/** 只推送这几类"有意义的节点"事件；chat 持久化、execution-graph 编排内部等噪声不推。 */
const StreamRelayEventKinds = new Set(['execution.agent', 'execution.state'])
/** execution.agent 里这些子类型是高频/低价值（token 增量、内部快照），只刷新 idle 不逐条推。 */
const StreamNoiseAgentEventTypes = new Set([
  'text-delta',
  'reasoning-delta',
  'turn-context',
  'assistant-raw',
  'worker-thread',
])
/** runtime 事件里这些 kind 是遥测/重连噪声，不推。 */
const StreamNoiseRuntimeKinds = new Set([
  'usage-telemetry',
  'context-usage-estimate',
  'reconnecting',
])

const MaxRequestBodyBytes = 1024 * 1024

/**
 * 定长比较：两边各自 SHA-256 后再 timingSafeEqual。
 * 直接用 `===` 比字符串是逐字节短路的，长度差本身也会泄漏；先摘要成定长再比可以把这两条一起堵掉。
 */
function matchesSecret(candidate: string, expected: string): boolean {
  const left = createHash('sha256').update(candidate, 'utf8').digest()
  const right = createHash('sha256').update(expected, 'utf8').digest()
  return timingSafeEqual(left, right)
}

class VelarHookHttpServer {
  private server: Nullable<Server> = null
  private endpoint: Nullable<VelarHookHttpEndpoint> = null
  private readonly sockets = new Set<Socket>()
  private readonly authenticatedSockets = new Set<Socket>()
  private readonly authenticatedStreams = new Set<ServerResponse>()
  private readonly sessionAccess: Pick<CloudSessionAccess, 'createLease'>

  constructor(private readonly options: VelarHookHttpServerOptions) {
    if (!options.token.trim()) {
      throw new AppError('VALIDATION', 'Velar hook HTTP token is required.')
    }
    this.sessionAccess = options.sessionAccess ?? cloudSessionAccess
  }

  public async start(): Promise<VelarHookHttpEndpoint> {
    if (this.endpoint) return this.endpoint

    const host = this.options.host ?? '127.0.0.1'
    const port = this.options.port ?? 0
    this.server = createServer((request, response) => {
      void this.handle(request, response)
    })
    this.server.on('connection', (socket) => {
      this.sockets.add(socket)
      socket.once('close', () => {
        this.sockets.delete(socket)
        this.authenticatedSockets.delete(socket)
      })
    })

    await new Promise<void>((resolve, reject) => {
      this.server?.once('error', reject)
      this.server?.listen(port, host, () => resolve())
    })
    const address = this.server.address() as AddressInfo
    this.endpoint = {
      host: address.address,
      port: address.port,
      url: `http://${address.address}:${address.port}`,
    }
    try {
      await this.writeEndpointFile(this.endpoint)
    } catch (error) {
      await this.stop()
      throw error
    }
    return this.endpoint
  }

  public async stop(): Promise<void> {
    const server = this.server
    this.server = null
    this.endpoint = null
    if (!server) {
      await this.removeEndpointFile()
      return
    }

    const stopped = new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING')
          reject(error)
        else resolve()
      })
    })
    this.revokeAuthenticatedConnections()
    for (const socket of this.sockets) socket.destroy()
    this.sockets.clear()
    await Promise.all([stopped, this.removeEndpointFile()])
  }

  /**
   * 登录失效时立即终止旧 SSE、keep-alive 和进行中的 HTTP 连接，但保留本机监听入口。
   * 后续请求会在读取命令体之前得到结构化 LOGIN_REQUIRED，而不是把操作码送入内部。
   */
  public revokeAuthenticatedConnections(): void {
    const event = `data: ${JSON.stringify({
      type: 'auth_required',
      at: Date.now(),
      code: 'LOGIN_REQUIRED',
      message: '请先登录 VelarOS 后再使用 Hooks。',
    })}\n\n`
    const streamSockets = new Set<Socket>()
    for (const response of this.authenticatedStreams) {
      if (response.writableEnded) continue
      const socket = response.socket
      if (socket) streamSockets.add(socket)
      response.end(event, () => socket?.destroy())
    }
    this.authenticatedStreams.clear()
    for (const socket of this.authenticatedSockets) {
      if (!streamSockets.has(socket)) socket.destroy()
    }
    this.authenticatedSockets.clear()
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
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

      /**
       * 命令路径：**云端**登录门下沉到网关，按命令 kind 判（同伴面免登录，闭集在契约里）。
       *
       * 这里放宽的只是云端**权益**门，安全边界一寸没动：本机来源门（挡浏览器）与 Bearer token
       * 门都在上面跑过了，能走到这一行的调用方必然持有本机凭据文件里的 token。读命令体因此不是
       * 「让未认证的操作码穿透到内部」——它已经过了认证，只是还没过计费/权益判定。
       *
       * 反过来说，同伴面要是继承云端登录门，断网或登出时同组会话就彼此失联，而那正是它们最需要
       * 互相打招呼的时候。
       */
      if (request.method === 'POST' && url.pathname === '/v1/hooks/commands') {
        this.trackAuthenticatedSocket(request.socket)
        const command = (await this.readJson(request)) as VelarHookCommand
        this.writeJson(response, 200, await this.options.gateway.execute(command))
        return
      }

      // 其余路径：Cloud 登录门禁必须早于 query/session 解析，外部操作码不会穿透到内部。
      const authorization = this.sessionAccess.createLease()
      this.trackAuthenticatedSocket(request.socket)

      if (request.method === 'GET' && url.pathname === '/v1/hooks/events') {
        authorization.assertCurrent()
        const query = await this.parseEventQuery(url)
        authorization.assertCurrent()
        this.writeJson(response, 200, this.options.runtime.listEvents(query))
        return
      }

      if (request.method === 'GET' && url.pathname === '/v1/hooks/stream') {
        await this.handleStream(request, response, url, authorization)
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

  /**
   * SSE 实时进度流：把该会话的运行事件（phase/tool/turn/done/error/等用户…）实时推给订阅方，
   * 高频 token 增量只刷新活跃时间、不逐条推；外加每 {@link StreamHeartbeatIntervalMs} 一条 heartbeat
   * （带 idleMs），即使无事件也让订阅方知道「还活着 + 已空转多久」，由订阅方自行判断卡死并决定 abort。
   */
  private async handleStream(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    authorization: CloudSessionLease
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

    const resolved = this.options.resolveSessionId
      ? await this.options.resolveSessionId(rawSessionId)
      : { sessionId: rawSessionId, found: true }
    authorization.assertCurrent()
    const memberSessionId = resolved.sessionId

    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    this.authenticatedStreams.add(response)

    let lastActivityAt = Date.now()
    const send = (event: Record<string, unknown>): void => {
      if (response.writableEnded) return
      response.write(`data: ${JSON.stringify(event)}\n\n`)
    }

    send({ type: 'connected', at: Date.now(), sessionId: memberSessionId, found: resolved.found })

    const unsubscribe = this.options.runtime.subscribe((hookEvent) => {
      if (hookEvent.sessionId !== memberSessionId) return
      // 任一事件（含被过滤的噪声）都刷新活跃时间，让 idleMs 如实反映「多久没动静」。
      lastActivityAt = Date.now()
      const payload = (hookEvent.payload ?? {}) as Record<string, unknown>
      const isCommandLifecycle = hookEvent.kind.startsWith('command.')
      // 只推有意义的节点：execution.agent / execution.state / command.*；其余(chat 持久化、
      // execution-graph 编排内部)不推。
      if (!StreamRelayEventKinds.has(hookEvent.kind) && !isCommandLifecycle) return
      if (hookEvent.kind === 'execution.agent') {
        const agentType = String(payload.type)
        if (StreamNoiseAgentEventTypes.has(agentType)) return
        if (agentType === 'runtime' && StreamNoiseRuntimeKinds.has(String(payload.runtimeKind)))
          return
      }
      // 注意：payload 里也有 type/kind，不能直接 spread 覆盖信封字段——嵌套到 payload 下保持清晰。
      send({
        type: 'event',
        at: hookEvent.timestamp,
        sequence: hookEvent.sequence,
        hookKind: hookEvent.kind,
        sessionId: memberSessionId,
        payload,
      })
    })

    const heartbeat = setInterval(() => {
      send({ type: 'heartbeat', at: Date.now(), idleMs: Date.now() - lastActivityAt })
    }, StreamHeartbeatIntervalMs)

    let cleanedUp = false
    const cleanup = (): void => {
      if (cleanedUp) return
      cleanedUp = true
      clearInterval(heartbeat)
      unsubscribe()
      this.authenticatedStreams.delete(response)
      if (!response.writableEnded) response.end()
    }
    request.on('close', cleanup)
    request.on('error', cleanup)
  }

  /**
   * 事件查询解析。**sessionId 必须走与命令面同一套 folder→成员解析**：事件按成员 id 精确等值
   * 过滤，传 folder(对话) id 进来会静默返回空列表——而 usage 承诺的是"所有命令统一解析"。
   * SSE 分支一直在解析，只有这条 GET 漏了，于是同一个 id 在 `events` 空、在 `stream` 有。
   */
  private async parseEventQuery(url: URL): Promise<VelarHookEventQuery> {
    const rawSessionId = url.searchParams.get('sessionId')?.trim()
    const resolveSessionId = this.options.resolveSessionId
    const sessionId: Nullable<string> = !rawSessionId
      ? null
      : resolveSessionId
        ? (await resolveSessionId(rawSessionId)).sessionId
        : rawSessionId
    return {
      afterSequence: this.parseNumber(url.searchParams.get('afterSequence')),
      limit: this.parseNumber(url.searchParams.get('limit')),
      sessionId: toOptional(sessionId),
      kinds: this.parseKinds(url.searchParams.get('kinds')),
    }
  }

  private parseNumber(value: Nullable<string>): number | undefined {
    if (!value) return undefined
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }

  private parseKinds(value: Nullable<string>): VelarHookEventKind[] | undefined {
    if (!value) return undefined
    const kinds = value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean) as VelarHookEventKind[]
    return kinds.length > 0 ? kinds : undefined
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
    if (request.headers.origin !== undefined) return false
    if (request.headers['sec-fetch-site'] !== undefined) return false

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
    const candidates = [bearer, typeof headerToken === 'string' ? headerToken : null]

    let authorized = false
    for (const candidate of candidates) {
      if (candidate === null) continue
      if (matchesSecret(candidate, this.options.token)) authorized = true
    }
    return authorized
  }

  private trackAuthenticatedSocket(socket: Socket): void {
    this.authenticatedSockets.add(socket)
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

  private async writeEndpointFile(endpoint: VelarHookHttpEndpoint): Promise<void> {
    if (!this.options.endpointStore) return

    await this.options.endpointStore.write({
      ...endpoint,
      token: this.options.token,
      updatedAt: Date.now(),
    })
  }

  private async removeEndpointFile(): Promise<void> {
    if (!this.options.endpointStore) return

    await this.options.endpointStore.remove()
  }
}

export { VelarHookHttpServer }
