import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'

import { type RawData,WebSocket, WebSocketServer } from 'ws'

import { AppError } from '@velaros/core/error'
import type {
  ExternalAgentBridgeBinding,
  ExternalAgentBridgeEvent,
  ExternalAgentBridgeStartPairingRequest,
  ExternalAgentBridgeStatus,
} from '@velaros/core/types'
import {
  type WebRemoteModelHostEvent,
  WebRemoteModelProtocolVersion,
  type WebRemoteModelRequest,
  type WebRemoteModelStreamPart,
} from '@velaros/model-runtime'

import { bindExternalAgentModelStreamOpener } from './ExternalAgentModelHost'

const BridgeHost = '127.0.0.1'
const BridgePortStart = 43_137
const BridgePortEnd = 43_147
const PairingLifetimeMs = 5 * 60_000
const BindingIdleLifetimeMs = 8 * 60 * 60_000
const MaxSocketPayloadBytes = 32 * 1_024 * 1_024
const MaxModelRequestBytes = 30 * 1_024 * 1_024
const SocketPath = '/v1/external-agent/ws'

interface PendingPairing extends ExternalAgentBridgeStartPairingRequest {
  code: string
  expiresAt: number
  expiryTimer?: ReturnType<typeof setTimeout>
}

interface ActiveModelRequest {
  id: string
  controller: ReadableStreamDefaultController<WebRemoteModelHostEvent>
  signal?: AbortSignal
  abortListener?: () => void
}

interface BridgeBindingRuntime {
  public: ExternalAgentBridgeBinding
  token: string
  socket: Nullable<WebSocket>
  commandSequence: number
  commands: BridgeCommand[]
  processedEventIds: Set<string>
  activeRequests: Map<string, ActiveModelRequest>
  lastError: Nullable<string>
}

interface BridgeCommand {
  sequence: number
  type: 'model_request' | 'cancel_model_request'
  payload: Record<string, unknown>
}

interface ExtensionPairRequest {
  code: string
  provider: 'chatgpt'
  conversationKey: string
  tabUrl: string
  modelLabel?: string
}

interface ExtensionEvent {
  type: 'model_stream' | 'model_error' | 'model_cancelled' | 'heartbeat' | 'page_state'
  requestId?: string
  parts?: unknown
  error?: string
  conversationKey?: string
}

interface ExtensionSocketMessage {
  version?: number
  type?: string
  code?: string
  token?: string
  bindingId?: string
  after?: number
  sequence?: number
  eventId?: string
  provider?: 'chatgpt'
  conversationKey?: string
  tabUrl?: string
  modelLabel?: string
  event?: unknown
}

type BridgeEventListener = (event: ExternalAgentBridgeEvent) => void

function isChromeExtensionOrigin(origin: unknown): origin is string {
  return isString(origin) && /^chrome-extension:\/\/[a-p]{32}$/u.test(origin)
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!isObject(value) || isArray(value)) {
    throw new AppError('VALIDATION', '请求必须是 JSON object。')
  }
  return value as Record<string, unknown>
}

function validateModelRequest(request: WebRemoteModelRequest): WebRemoteModelRequest {
  if (request.protocolVersion !== WebRemoteModelProtocolVersion) {
    throw new AppError('VALIDATION', '网页模型请求协议版本不受支持。')
  }
  if (!isNonBlankString(request.requestId) || !isNonBlankString(request.modelId)) {
    throw new AppError('VALIDATION', '网页模型请求缺少 requestId 或 modelId。')
  }
  if (!isNonBlankString(request.contextDigest) || !isArray(request.prompt)) {
    throw new AppError('VALIDATION', '网页模型请求缺少规范化上下文。')
  }
  const serialized = JSON.stringify(request)
  if (serialized.length > MaxModelRequestBytes) {
    throw new AppError('VALIDATION', '网页模型请求超过 30 MB 传输上限。')
  }
  return request
}

/** Loopback control plane plus AI SDK data transport for the browser extension. */
export class ExternalAgentBridgeService {
  private readonly log = Log.tag('ExternalAgentBridge')
  private readonly listeners = new Set<BridgeEventListener>()
  private readonly pairings = new Map<string, PendingPairing>()
  private readonly bindingsBySession = new Map<string, BridgeBindingRuntime>()
  private readonly bindingsByToken = new Map<string, BridgeBindingRuntime>()
  private server: Nullable<Server> = null
  private webSocketServer: Nullable<WebSocketServer> = null
  private endpoint: Nullable<string> = null
  private pairingFailureCount = 0
  private pairingBlockedUntil = 0
  private readonly unbindModelHost: () => void

  constructor(
    private readonly options: {
      isAvailable?: () => boolean
      authorizeAccess?: () => Promise<void>
      resolveExtensionRoot?: () => Nullable<string>
      pairingLifetimeMs?: number
    } = {}
  ) {
    this.unbindModelHost = bindExternalAgentModelStreamOpener((request, signal) =>
      this.openModelStream(request, signal)
    )
  }

  public subscribe(listener: BridgeEventListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public getStatus(sessionId: string): ExternalAgentBridgeStatus {
    this.expireStaleState()
    const pairing = this.pairings.get(sessionId) ?? null
    const binding = this.bindingsBySession.get(sessionId) ?? null
    const activeRequestId = binding?.activeRequests.keys().next().value ?? null
    const phase = binding
      ? !binding.socket
        ? 'reconnecting'
        : binding.activeRequests.size > 0
          ? 'busy'
          : binding.lastError
            ? 'error'
            : 'connected'
      : pairing
        ? 'pairing'
        : 'disabled'
    return {
      sessionId,
      phase,
      endpoint: this.endpoint,
      extensionRoot: this.options.resolveExtensionRoot?.() ?? null,
      pairingCode: pairing?.code ?? null,
      pairingExpiresAt: pairing?.expiresAt ?? null,
      binding: binding?.public ?? null,
      activeTurnId: activeRequestId,
      error: binding?.lastError ?? null,
    }
  }

  public async startPairing(
    request: ExternalAgentBridgeStartPairingRequest
  ): Promise<ExternalAgentBridgeStatus> {
    if (this.options.isAvailable && !this.options.isAvailable()) {
      throw new AppError('UNAVAILABLE', '网页 Agent 桥插件尚未安装、启用，或当前账号未获得授权。')
    }
    await this.options.authorizeAccess?.()
    await this.ensureServer()
    const existingBinding = this.bindingsBySession.get(request.sessionId)
    if (existingBinding) this.clearBinding(existingBinding, '网页模型已重新配对。')
    let code: string
    do code = String(randomInt(100_000, 1_000_000))
    while ([...this.pairings.values()].some((entry) => entry.code === code))
    this.clearPairing(request.sessionId)
    const pairingLifetimeMs = this.options.pairingLifetimeMs ?? PairingLifetimeMs
    const pairing: PendingPairing = {
      ...request,
      workspaceRoot: toNullable(request.workspaceRoot?.trim()),
      browserSiteUrl: toNullable(request.browserSiteUrl?.trim()),
      code,
      expiresAt: Date.now() + pairingLifetimeMs,
    }
    pairing.expiryTimer = setTimeout(() => {
      if (this.pairings.get(request.sessionId) !== pairing) return
      this.clearPairing(request.sessionId)
      this.emitStatus(request.sessionId)
    }, pairingLifetimeMs)
    pairing.expiryTimer.unref?.()
    this.pairings.set(request.sessionId, pairing)
    this.emitStatus(request.sessionId)
    return this.getStatus(request.sessionId)
  }

  public disconnect(sessionId: string): ExternalAgentBridgeStatus {
    const binding = this.bindingsBySession.get(sessionId)
    if (binding) this.clearBinding(binding, '网页模型连接已断开。')
    this.clearPairing(sessionId)
    this.emitStatus(sessionId)
    return this.getStatus(sessionId)
  }

  public async openModelStream(
    rawRequest: WebRemoteModelRequest,
    signal?: AbortSignal
  ): Promise<ReadableStream<WebRemoteModelHostEvent>> {
    this.expireStaleState()
    await this.options.authorizeAccess?.()
    const request = validateModelRequest(rawRequest)
    const binding = this.resolveBinding(request.sessionId)
    if (binding.socket?.readyState !== WebSocket.OPEN) {
      throw new AppError('NETWORK', '网页 Agent 扩展连接已中断，正在等待自动恢复。')
    }
    if (binding.activeRequests.size > 0) {
      throw new AppError('CONFLICT', 'ChatGPT 网页会话仍在处理上一项模型请求。')
    }
    if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError')

    const normalizedRequest: WebRemoteModelRequest = {
      ...request,
      sessionId: binding.public.sessionId,
      remoteContextKey: binding.public.id,
    }
    binding.lastError = null

    return new ReadableStream<WebRemoteModelHostEvent>({
      start: (controller) => {
        const active: ActiveModelRequest = {
          id: normalizedRequest.requestId,
          controller,
          signal,
        }
        if (signal) {
          active.abortListener = () => {
            this.cancelModelRequest(binding, normalizedRequest.requestId, '模型请求已取消。')
          }
          signal.addEventListener('abort', active.abortListener, { once: true })
        }
        binding.activeRequests.set(active.id, active)
        this.enqueueCommand(binding, 'model_request', { request: normalizedRequest })
        this.emitStatus(binding.public.sessionId)
      },
      cancel: () => {
        this.cancelModelRequest(binding, normalizedRequest.requestId, '模型流已取消。')
      },
    })
  }

  public dispose(): void {
    this.unbindModelHost()
    for (const binding of [...this.bindingsBySession.values()]) {
      this.clearBinding(binding, '网页模型桥已关闭。')
    }
    for (const sessionId of [...this.pairings.keys()]) this.clearPairing(sessionId)
    this.webSocketServer?.close()
    this.webSocketServer = null
    this.server?.close()
    this.server = null
    this.endpoint = null
  }

  private async ensureServer(): Promise<void> {
    if (this.server && this.endpoint) return
    for (let port = BridgePortStart; port <= BridgePortEnd; port += 1) {
      const server = createServer((_request, response) => {
        response.statusCode = 404
        response.end()
      })
      const webSocketServer = new WebSocketServer({
        noServer: true,
        maxPayload: MaxSocketPayloadBytes,
      })
      server.on('upgrade', (request, socket, head) => {
        const requestPath = request.url?.split('?', 1)[0] ?? '/'
        if (requestPath !== SocketPath || !isChromeExtensionOrigin(request.headers.origin)) {
          socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
          return
        }
        webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
          webSocketServer.emit('connection', webSocket, request)
        })
      })
      webSocketServer.on('connection', (socket) => this.acceptWebSocket(socket))
      const listening = await new Promise<boolean>((resolve) => {
        const onError = (error: NodeJS.ErrnoException) => {
          server.off('listening', onListening)
          if (error.code !== 'EADDRINUSE') {
            this.log.debug('loopback bridge port unavailable', { port, error })
          }
          resolve(false)
        }
        const onListening = () => {
          server.off('error', onError)
          resolve(true)
        }
        server.once('error', onError)
        server.once('listening', onListening)
        server.listen(port, BridgeHost)
      })
      if (!listening) {
        webSocketServer.close()
        server.close()
        continue
      }
      this.server = server
      this.webSocketServer = webSocketServer
      this.endpoint = `ws://${BridgeHost}:${port}${SocketPath}`
      this.log.info('local extension bridge listening', { endpoint: this.endpoint })
      return
    }
    throw new AppError(
      'NETWORK',
      `无法在 ${BridgePortStart}-${BridgePortEnd} 启动本地网页 Agent 桥。`
    )
  }

  private acceptWebSocket(socket: WebSocket): void {
    let binding: Nullable<BridgeBindingRuntime> = null
    let processing = Promise.resolve()
    socket.on('message', (data, isBinary) => {
      processing = processing
        .then(async () => {
          binding = await this.handleWebSocketMessage(socket, binding, data, isBinary)
        })
        .catch((error) => {
          this.log.warn('extension WebSocket message failed', error)
          this.sendSocket(socket, {
            version: 1,
            type: 'error',
            code: error instanceof AppError ? error.code : 'UNKNOWN',
            error: AppError.getMessage(error),
          })
        })
    })
    socket.on('close', () => {
      if (!binding || binding.socket !== socket) return
      binding.socket = null
      binding.public.lastSeenAt = Date.now()
      this.emitStatus(binding.public.sessionId)
    })
    socket.on('error', (error) => this.log.debug('extension WebSocket closed with error', error))
  }

  private async handleWebSocketMessage(
    socket: WebSocket,
    currentBinding: Nullable<BridgeBindingRuntime>,
    data: RawData,
    isBinary: boolean
  ): Promise<Nullable<BridgeBindingRuntime>> {
    if (isBinary) throw new AppError('VALIDATION', '扩展不能向本地桥发送未声明的二进制帧。')
    let message: ExtensionSocketMessage
    try {
      message = JSON.parse(data.toString()) as ExtensionSocketMessage
    } catch (error) {
      throw new AppError('VALIDATION', 'WebSocket 消息不是有效 JSON。', error)
    }
    if (message.version !== 1 || !isNonBlankString(message.type)) {
      throw new AppError('VALIDATION', 'WebSocket 协议版本或消息类型无效。')
    }

    if (message.type === 'probe') {
      this.sendSocket(socket, {
        version: 1,
        type: 'hello',
        service: 'velaros-external-agent',
        protocol: 1,
        modelProtocol: WebRemoteModelProtocolVersion,
      })
      return currentBinding
    }

    if (message.type === 'pair') {
      if (currentBinding) throw new AppError('CONFLICT', '当前 WebSocket 已经完成配对。')
      const result = await this.pairExtension(asRecord(message))
      const binding = this.bindingsByToken.get(result.token)!
      this.attachSocket(binding, socket)
      this.sendSocket(socket, {
        version: 1,
        type: 'paired',
        token: result.token,
        binding: result.binding,
      })
      this.replayCommands(binding, 0)
      return binding
    }

    if (message.type === 'resume') {
      if (currentBinding) throw new AppError('CONFLICT', '当前 WebSocket 已经绑定。')
      this.expireStaleState()
      const binding = isNonBlankString(message.token)
        ? this.bindingsByToken.get(message.token.trim())
        : null
      if (!binding || binding.public.id !== message.bindingId) {
        throw new AppError('PERMISSION', '桥恢复令牌无效。')
      }
      await this.options.authorizeAccess?.()
      const after = isNumber(message.after) && Number.isInteger(message.after) ? message.after : 0
      if (after < 0 || after > binding.commandSequence) {
        throw new AppError('VALIDATION', 'WebSocket 恢复序号超出当前命令范围。')
      }
      this.attachSocket(binding, socket)
      this.sendSocket(socket, {
        version: 1,
        type: 'resumed',
        binding: binding.public,
        after,
      })
      this.replayCommands(binding, after)
      return binding
    }

    if (!currentBinding || currentBinding.socket !== socket) {
      throw new AppError('PERMISSION', 'WebSocket 尚未完成配对或恢复。')
    }
    currentBinding.public.lastSeenAt = Date.now()

    if (message.type === 'ping') {
      this.sendSocket(socket, { version: 1, type: 'pong', at: Date.now() })
      return currentBinding
    }
    if (message.type === 'ack') {
      const sequence =
        isNumber(message.sequence) && Number.isInteger(message.sequence) ? message.sequence : 0
      if (sequence < 0 || sequence > currentBinding.commandSequence) {
        throw new AppError('VALIDATION', 'WebSocket ACK 序号超出当前命令范围。')
      }
      currentBinding.commands = currentBinding.commands.filter(
        (command) => command.sequence > sequence
      )
      return currentBinding
    }
    if (message.type === 'event') {
      if (!isNonBlankString(message.eventId)) {
        throw new AppError('VALIDATION', '扩展事件缺少 eventId。')
      }
      if (currentBinding.processedEventIds.has(message.eventId)) {
        this.sendSocket(socket, { version: 1, type: 'event_ack', eventId: message.eventId })
        return currentBinding
      }
      await this.handleExtensionEvent(currentBinding, asRecord(message.event))
      currentBinding.processedEventIds.add(message.eventId)
      if (currentBinding.processedEventIds.size > 256) {
        const oldest = currentBinding.processedEventIds.values().next().value
        if (oldest) currentBinding.processedEventIds.delete(oldest)
      }
      this.sendSocket(socket, { version: 1, type: 'event_ack', eventId: message.eventId })
      return currentBinding
    }
    if (message.type === 'disconnect') {
      const sessionId = currentBinding.public.sessionId
      this.clearBinding(currentBinding, '网页模型连接已断开。')
      this.sendSocket(socket, { version: 1, type: 'disconnected' })
      this.emitStatus(sessionId)
      return null
    }
    throw new AppError('VALIDATION', `未知的 WebSocket 消息：${message.type}`)
  }

  private attachSocket(binding: BridgeBindingRuntime, socket: WebSocket): void {
    if (binding.socket && binding.socket !== socket) binding.socket.close(4001, 'replaced')
    binding.socket = socket
    binding.lastError = null
    binding.public.lastSeenAt = Date.now()
    this.emitStatus(binding.public.sessionId)
  }

  private sendSocket(socket: Nullable<WebSocket>, message: Record<string, unknown>): void {
    if (socket?.readyState !== WebSocket.OPEN) return
    socket.send(JSON.stringify(message))
  }

  private replayCommands(binding: BridgeBindingRuntime, after: number): void {
    for (const command of binding.commands) {
      if (command.sequence > after) {
        this.sendSocket(binding.socket, { version: 1, type: 'command', command })
      }
    }
  }

  private async pairExtension(body: Record<string, unknown>): Promise<{
    token: string
    binding: ExternalAgentBridgeBinding
  }> {
    this.expireStaleState()
    await this.options.authorizeAccess?.()
    const request = body as unknown as ExtensionPairRequest
    if (this.pairingBlockedUntil > Date.now()) {
      throw new AppError('PERMISSION', '配对尝试过于频繁，请稍后再试。')
    }
    const pairing = isString(request.code)
      ? [...this.pairings.values()].find((entry) => entry.code === request.code.trim())
      : null
    if (!pairing) {
      this.pairingFailureCount += 1
      if (this.pairingFailureCount >= 5) {
        this.pairingFailureCount = 0
        this.pairingBlockedUntil = Date.now() + 30_000
      }
      throw new AppError('PERMISSION', '配对码不正确。')
    }
    if (request.provider !== 'chatgpt') throw new AppError('VALIDATION', '当前只支持 ChatGPT。')
    if (!isNonBlankString(request.conversationKey) || !isNonBlankString(request.tabUrl)) {
      throw new AppError('VALIDATION', '缺少 ChatGPT 会话信息。')
    }
    if (!request.tabUrl.startsWith('https://chatgpt.com/')) {
      throw new AppError('PERMISSION', '只能绑定 chatgpt.com 页面。')
    }

    const now = Date.now()
    const token = randomBytes(32).toString('base64url')
    const existingBinding = this.bindingsBySession.get(pairing.sessionId)
    if (existingBinding) this.clearBinding(existingBinding, '网页模型已重新配对。')
    const binding: BridgeBindingRuntime = {
      token,
      socket: null,
      commandSequence: 0,
      commands: [],
      processedEventIds: new Set(),
      activeRequests: new Map(),
      lastError: null,
      public: {
        id: randomUUID(),
        provider: 'chatgpt',
        sessionId: pairing.sessionId,
        workspaceSpace: pairing.workspaceSpace,
        workspaceRoot: toNullable(pairing.workspaceRoot),
        browserSiteUrl: toNullable(pairing.browserSiteUrl),
        conversationKey: request.conversationKey.trim(),
        tabUrl: request.tabUrl.trim(),
        modelLabel: toNullable(request.modelLabel?.trim()),
        connectedAt: now,
        lastSeenAt: now,
      },
    }
    this.bindingsBySession.set(binding.public.sessionId, binding)
    this.bindingsByToken.set(token, binding)
    this.clearPairing(pairing.sessionId)
    this.pairingFailureCount = 0
    this.pairingBlockedUntil = 0
    this.emitStatus(binding.public.sessionId)
    return { token, binding: binding.public }
  }

  private resolveBinding(sessionId?: string): BridgeBindingRuntime {
    if (isNonBlankString(sessionId)) {
      const binding = this.bindingsBySession.get(sessionId.trim())
      if (!binding) throw new AppError('NOT_FOUND', '当前会话尚未连接网页 Agent。')
      return binding
    }
    const bindings = [...this.bindingsBySession.values()]
    if (bindings.length === 1) return bindings[0]!
    if (bindings.isEmpty) throw new AppError('NOT_FOUND', '尚未连接网页 Agent。')
    throw new AppError('CONFLICT', '存在多个网页 Agent 连接，模型请求缺少 sessionId。')
  }

  private enqueueCommand(
    binding: BridgeBindingRuntime,
    type: BridgeCommand['type'],
    payload: Record<string, unknown>
  ): void {
    const command = { sequence: ++binding.commandSequence, type, payload }
    binding.commands = [...binding.commands, command].slice(-100)
    this.sendSocket(binding.socket, { version: 1, type: 'command', command })
  }

  private async handleExtensionEvent(
    binding: BridgeBindingRuntime,
    raw: Record<string, unknown>
  ): Promise<void> {
    const event = raw as unknown as ExtensionEvent
    binding.public.lastSeenAt = Date.now()
    if (event.type === 'heartbeat' || event.type === 'page_state') return
    if (!isNonBlankString(event.requestId)) {
      throw new AppError('VALIDATION', '网页模型事件缺少 requestId。')
    }
    const active = binding.activeRequests.get(event.requestId)
    if (!active) return
    if (isNonBlankString(event.conversationKey)) {
      binding.public.conversationKey = event.conversationKey.trim()
    }

    if (event.type === 'model_stream') {
      if (!isArray(event.parts)) throw new AppError('VALIDATION', '网页模型流缺少 parts。')
      for (const rawPart of event.parts) {
        const part = asRecord(rawPart) as WebRemoteModelStreamPart
        if (!isNonBlankString(part.type)) {
          throw new AppError('VALIDATION', '网页模型流部件缺少 type。')
        }
        const delivered = this.enqueueModelEvent(active, {
          type: 'stream-part',
          requestId: active.id,
          part,
        })
        if (!delivered) {
          this.completeModelRequest(binding, active)
          break
        }
        if (part.type === 'finish') {
          binding.lastError = null
          this.completeModelRequest(binding, active)
          break
        }
      }
      return
    }
    if (event.type === 'model_cancelled') {
      this.enqueueModelEvent(active, { type: 'cancelled', requestId: active.id })
      this.completeModelRequest(binding, active)
      return
    }
    if (event.type === 'model_error') {
      const error = event.error?.trim() || 'ChatGPT 网页模型请求失败。'
      binding.lastError = error
      this.enqueueModelEvent(active, { type: 'error', requestId: active.id, error })
      this.completeModelRequest(binding, active)
      return
    }
    throw new AppError('VALIDATION', `未知的网页模型事件：${event.type}`)
  }

  private cancelModelRequest(
    binding: BridgeBindingRuntime,
    requestId: string,
    reason: string
  ): void {
    const active = binding.activeRequests.get(requestId)
    if (!active) return
    this.enqueueCommand(binding, 'cancel_model_request', { requestId })
    this.enqueueModelEvent(active, { type: 'cancelled', requestId })
    this.completeModelRequest(binding, active)
    this.log.debug('web model request cancelled', { requestId, reason })
  }

  private completeModelRequest(binding: BridgeBindingRuntime, active: ActiveModelRequest): void {
    if (binding.activeRequests.get(active.id) !== active) return
    binding.activeRequests.delete(active.id)
    if (active.signal && active.abortListener) {
      active.signal.removeEventListener('abort', active.abortListener)
    }
    try {
      active.controller.close()
    } catch {
      // The AI SDK may already have cancelled the ReadableStream.
    }
    this.emitStatus(binding.public.sessionId)
  }

  private enqueueModelEvent(active: ActiveModelRequest, event: WebRemoteModelHostEvent): boolean {
    try {
      active.controller.enqueue(event)
      return true
    } catch {
      // The consumer may cancel its ReadableStream before the extension observes cancellation.
      return false
    }
  }

  private failAllModelRequests(binding: BridgeBindingRuntime, error: string): void {
    binding.lastError = error
    for (const active of [...binding.activeRequests.values()]) {
      this.enqueueModelEvent(active, { type: 'error', requestId: active.id, error })
      this.completeModelRequest(binding, active)
    }
  }

  private clearBinding(binding: BridgeBindingRuntime, reason: string): void {
    this.failAllModelRequests(binding, reason)
    this.bindingsBySession.delete(binding.public.sessionId)
    this.bindingsByToken.delete(binding.token)
    if (binding.socket?.readyState === WebSocket.OPEN) binding.socket.close(1000, 'disconnected')
    binding.socket = null
  }

  private expireStaleState(): void {
    const now = Date.now()
    if (this.options.isAvailable && !this.options.isAvailable()) {
      for (const sessionId of [...this.pairings.keys()]) this.clearPairing(sessionId)
      for (const binding of [...this.bindingsBySession.values()]) {
        this.clearBinding(binding, '网页 Agent 桥授权已失效。')
      }
      return
    }
    for (const [sessionId, pairing] of this.pairings) {
      if (pairing.expiresAt <= now) this.clearPairing(sessionId)
    }
    for (const binding of [...this.bindingsBySession.values()]) {
      if (now - binding.public.lastSeenAt <= BindingIdleLifetimeMs) continue
      const sessionId = binding.public.sessionId
      this.clearBinding(binding, '网页 Agent 桥连接已经过期。')
      this.emitStatus(sessionId)
    }
  }

  private clearPairing(sessionId: string): void {
    const pairing = this.pairings.get(sessionId)
    if (!pairing) return
    if (pairing.expiryTimer) clearTimeout(pairing.expiryTimer)
    this.pairings.delete(sessionId)
  }

  private emitStatus(sessionId: string): void {
    this.emit({ type: 'status-changed', status: this.getStatus(sessionId) })
  }

  private emit(event: ExternalAgentBridgeEvent): void {
    for (const listener of this.listeners) listener(event)
  }
}

export {
  BridgePortEnd as ExternalAgentBridgePortEnd,
  BridgePortStart as ExternalAgentBridgePortStart,
}
