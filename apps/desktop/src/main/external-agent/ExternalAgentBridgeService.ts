import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'

import {
  ExternalAgentBridgeProtocolDescriptor,
  ExternalAgentBridgeProtocolVersion,
  parseExternalAgentBridgeClientMessage,
} from '@velaros-ai/agent/protocol/external-agent-bridge'
import {
  isNonBlankString,
  isPlainObject,
  isPresent,
  isString,
  Log,
  toNullable,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { type TimerLease, TimerScope } from '@velaros-ai/core/utils/TimerScope'
import { type RawData, WebSocket, WebSocketServer } from 'ws'

import type {
  ExternalAgentBridgeAppEdition,
  ExternalAgentBridgeBinding,
  ExternalAgentBridgeDeviceRequest,
  ExternalAgentBridgeEvent,
  ExternalAgentBridgeStatus,
  ExternalAgentRemoteMessage,
  ExternalAgentRemoteSession,
  ExternalAgentRemoteSessionPhase,
  ExternalAgentRemoteToolActivity,
  WebConversationBinding,
  WebConversationProviderSnapshot,
  WebConversationWorkspaceCatalog,
  WebWireToolCallEnvelope,
  WebWireToolCatalogSnapshot,
  WebWireToolResultEnvelope,
} from '@velaros/ipc'
import {
  createWebConversationBinding,
  normalizeWebConversationProviderCapabilities,
  normalizeWebConversationProviderSnapshot,
  WebConversationProtocolVersion,
} from '@velaros/ipc'

import type {
  ExternalAgentBridgeCredential,
  ExternalAgentBridgeCredentialStoreLike,
} from '../storage/external-agent/ExternalAgentBridgeCredentialStore'

import type { ProviderWorkspaceTarget } from './ProviderWorkspaceCatalog'
import { normalizeWebWireToolCallEnvelope } from './WebConversationProtocol'

const BridgeHost = '127.0.0.1'
const BridgePortStart = 43_137
const BridgePortEnd = 43_147
const BridgeTransportProtocolVersion = ExternalAgentBridgeProtocolVersion
const PairingLifetimeMs = 5 * 60_000
const MaxSocketPayloadBytes = 32 * 1_024 * 1_024
const SocketPath = ExternalAgentBridgeProtocolDescriptor.socketPath
const ToolContractRenewAfterMs = 10 * 60_000
const ToolContractRenewAfterTurns = 6
const MaxProviderOwnedSurfaces = 32
const MaxRemoteSessionMessages = 200
const MaxRemoteMessageChars = 200_000
const MaxRemoteSessionTools = 100
const MaxRemoteToolValueChars = 64_000

interface PendingPairing {
  code: string
  expiresAt: number
  expiryTimer?: TimerLease
}

interface BridgeDeviceRuntime {
  public: ExternalAgentBridgeBinding
  token: string
  socket: Nullable<WebSocket>
  commandSequence: number
  commands: BridgeCommand[]
  processedEventIds: Set<string>
  /** 官网可见、Desktop 无界面的 Kernel 执行会话。 */
  providerOwnedSurfaces: Map<string, ProviderOwnedSurfaceRuntime>
  lastError: Nullable<string>
}

interface BridgeCommand {
  sequence: number
  type:
    | 'provider_surface_contract'
    | 'provider_surface_tool_progress'
    | 'provider_surface_tool_result'
    | 'provider_workspace_catalog'
  payload: Record<string, unknown>
}

interface ProviderOwnedSurfaceRuntime {
  surfaceId: string
  /** 仅供 Kernel/ToolContext 使用，不对应 ChatSession，也不会写入侧栏。 */
  kernelSessionId: string
  workspaceBindingId: string
  workspaceTargetKey: string
  binding: WebConversationBinding
  title: string
  phase: ExternalAgentRemoteSessionPhase
  messages: ExternalAgentRemoteMessage[]
  tools: ExternalAgentRemoteToolActivity[]
  createdAt: number
  error: Nullable<string>
  activeToolCallIds: Set<string>
  lastSeenAt: number
}

/** 扩展→宿主配对请求的线格式（外部输入，字段一律 unknown，逐字段经守卫收窄后才可信）。 */
interface ExtensionPairRequest {
  code?: unknown
  provider?: unknown
  tabUrl?: unknown
  modelLabel?: unknown
  capabilities?: unknown
  providerSnapshot?: unknown
}

/** 扩展→宿主事件的线格式（外部输入，字段一律 unknown，消费点经 requireBridgeString 等守卫收窄）。 */
interface ExtensionEvent {
  type?: unknown
  tabUrl?: unknown
  modelLabel?: unknown
  snapshot?: unknown
  event?: unknown
  correlationId?: unknown
  surfaceId?: unknown
  workspaceBindingId?: unknown
  providerConversationId?: unknown
  providerParentMessageId?: unknown
  contractAcknowledged?: unknown
  phase?: unknown
  message?: unknown
  error?: unknown
  call?: unknown
}

type BridgeEventListener = (event: ExternalAgentBridgeEvent) => void

function isChromeExtensionOrigin(origin: unknown): origin is string {
  return isString(origin) && /^chrome-extension:\/\/[a-p]{32}$/u.test(origin)
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new AppError('VALIDATION', '请求必须是 JSON object。')
  }
  return value as Record<string, unknown>
}

function requireBridgeString(value: unknown, field: string, maxLength = 512): string {
  if (!isNonBlankString(value)) throw new AppError('VALIDATION', `网页桥事件缺少 ${field}。`)
  const normalized = value.trim()
  if (normalized.length > maxLength)
    throw new AppError('VALIDATION', `网页桥事件的 ${field} 超过允许长度。`)
  return normalized
}

function optionalBridgeString(value: unknown, maxLength = 512): Nullable<string> {
  if (!isNonBlankString(value)) return null
  return value.trim().slice(0, maxLength)
}

function normalizeRemoteMessage(value: unknown): Nullable<ExternalAgentRemoteMessage> {
  if (!isPlainObject(value)) return null
  const id = optionalBridgeString(value.id, 160)
  const role = value.role === 'user' || value.role === 'assistant' ? value.role : null
  const text = optionalBridgeString(value.text, MaxRemoteMessageChars)
  if (!id || !role || !text) return null
  const timestamp = Number(value.timestamp)
  return {
    id,
    role,
    text,
    timestamp: Number.isFinite(timestamp) && timestamp > 0 ? timestamp : Date.now(),
  }
}

function normalizeRemoteSessionPhase(value: unknown): Nullable<ExternalAgentRemoteSessionPhase> {
  return value === 'running' || value === 'completed' || value === 'error' ? value : null
}

function remoteSessionTitle(
  message: Nullable<ExternalAgentRemoteMessage>,
  provider: string
): string {
  const text = message?.role === 'user' ? message.text.replace(/\s+/gu, ' ').trim() : ''
  if (!text) return `${provider === 'chatgpt' ? 'ChatGPT' : provider} 远程会话`
  return text.length > 48 ? `${text.slice(0, 48)}…` : text
}

function boundedRemoteToolValue(value: unknown): unknown {
  if (!isPresent(value)) return null
  try {
    const serialized = JSON.stringify(value)
    if (serialized.length <= MaxRemoteToolValueChars) return JSON.parse(serialized)
    return { truncated: true, preview: serialized.slice(0, MaxRemoteToolValueChars) }
  } catch {
    // arch-guard:silent-catch-ok 不可序列化的远端工具值退回字符串预览，属有界降级
    return String(value).slice(0, MaxRemoteToolValueChars)
  }
}

/** 由设备生命周期托管的本地回环控制面，用于承载官网拥有上下文的网页会话。 */
export class ExternalAgentBridgeService {
  private readonly log = Log.tag('ExternalAgentBridge')
  private readonly listeners = new Set<BridgeEventListener>()
  private readonly timers = new TimerScope({ name: 'ExternalAgentBridgeService' })
  private readonly additionalProviderWorkspaceTargets = new Map<string, ProviderWorkspaceTarget>()
  private device: Nullable<BridgeDeviceRuntime> = null
  private pairing: Nullable<PendingPairing> = null
  private server: Nullable<Server> = null
  private webSocketServer: Nullable<WebSocketServer> = null
  private endpoint: Nullable<string> = null
  private initialization: Nullable<Promise<void>> = null
  private pairingFailureCount = 0
  private pairingBlockedUntil = 0
  constructor(
    private readonly options: {
      isAvailable?: () => boolean
      authorizeAccess?: () => Promise<void>
      resolveExtensionRoot?: () => Nullable<string>
      credentialStore?: ExternalAgentBridgeCredentialStoreLike
      pairingLifetimeMs?: number
      appVersion?: string
      appEdition?: ExternalAgentBridgeAppEdition
      resolveWebConversationToolCatalog?: (input: {
        sessionId: string
        workspaceSpace: WebConversationBinding['workspaceSpace']
        readOnly: boolean
      }) => Promise<WebWireToolCatalogSnapshot>
      executeWebConversationTool?: (input: {
        sessionId: string
        workspaceSpace: WebConversationBinding['workspaceSpace']
        readOnly: boolean
        call: WebWireToolCallEnvelope
        onProgress: (text: string) => void
      }) => Promise<WebWireToolResultEnvelope>
      disposeWebConversationToolSession?: (sessionId: string) => void
      disposeWebConversationTools?: () => void
      resolveProviderWorkspaceTargets?: () =>
        ProviderWorkspaceTarget[] | Promise<ProviderWorkspaceTarget[]>
      pickProviderProjectWorkspace?: () =>
        Nullable<ProviderWorkspaceTarget> | Promise<Nullable<ProviderWorkspaceTarget>>
      bindProviderWorkspaceTarget?: (input: {
        sessionId: string
        target: ProviderWorkspaceTarget
      }) => void | Promise<void>
    } = {}
  ) {}

  public async initialize(): Promise<void> {
    if (this.initialization) return this.initialization
    // 不可用（插件没装 / 账号没开通）时**不绑端口**：否则每个用户开机后都凭空多一个
    // 127.0.0.1 监听和一份加载进内存的设备凭据，而他从没打算用这个桥。
    //
    // 这次"空初始化"刻意不写进 `this.initialization`：可用性是会翻转的（装上插件、账号开通），
    // 缓存了就再也拉不起来了。四个入口（status / pairing / resume / pair）都会先 initialize，
    // 翻转之后下一次调用自然把服务器带起来。
    if (this.options.isAvailable && !this.options.isAvailable()) return
    const operation = (async () => {
      await this.ensureServer()
      const credential = await this.options.credentialStore?.load()
      if (credential && !this.device) this.device = this.createDeviceRuntime(credential)
    })()
    this.initialization = operation
    try {
      await operation
    } catch (error) {
      if (this.initialization === operation) this.initialization = null
      throw error
    }
  }

  public subscribe(listener: BridgeEventListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public async getStatus(sessionId: string): Promise<ExternalAgentBridgeStatus> {
    await this.initialize()
    this.expirePairing()
    const available = !this.options.isAvailable || this.options.isAvailable()
    const device = available ? this.device : null
    const phase = device
      ? !device.socket
        ? 'reconnecting'
        : device.lastError
          ? 'error'
          : 'connected'
      : this.pairing
        ? 'pairing'
        : 'disabled'
    return {
      sessionId,
      phase,
      endpoint: this.endpoint,
      extensionRoot: toNullable(this.options.resolveExtensionRoot?.()),
      pairingCode: toNullable(this.pairing?.code),
      pairingExpiresAt: toNullable(this.pairing?.expiresAt),
      binding: toNullable(device?.public),
      remoteSessions: device ? this.snapshotRemoteSessions(device) : [],
      error: toNullable(device?.lastError),
    }
  }

  private snapshotRemoteSessions(device: BridgeDeviceRuntime): ExternalAgentRemoteSession[] {
    return [...device.providerOwnedSurfaces.values()]
      .sort((left, right) => right.lastSeenAt - left.lastSeenAt)
      .map((runtime) => ({
        id: runtime.surfaceId,
        provider: device.public.provider,
        title: runtime.title,
        workspaceSpace: runtime.binding.workspaceSpace,
        phase: runtime.phase,
        messages: runtime.messages.map((message) => ({ ...message })),
        tools: runtime.tools.map((tool) => ({
          ...tool,
          input: { ...tool.input },
        })),
        createdAt: runtime.createdAt,
        updatedAt: runtime.lastSeenAt,
        error: runtime.error,
      }))
  }

  public async getProviderSnapshot(): Promise<Nullable<WebConversationProviderSnapshot>> {
    await this.initialize()
    return toNullable(this.device?.public.providerSnapshot)
  }

  public async startPairing(
    _request: ExternalAgentBridgeDeviceRequest
  ): Promise<ExternalAgentBridgeStatus> {
    if (this.options.isAvailable && !this.options.isAvailable()) {
      throw new AppError('UNAVAILABLE', '网页 Agent 桥插件尚未安装、启用，或当前账号未获得授权。')
    }
    await this.options.authorizeAccess?.()
    await this.initialize()
    let code: string
    do code = String(randomInt(100_000, 1_000_000))
    while (this.pairing?.code === code)
    this.clearPairing()
    const pairingLifetimeMs = this.options.pairingLifetimeMs ?? PairingLifetimeMs
    const pairing: PendingPairing = {
      code,
      expiresAt: Date.now() + pairingLifetimeMs,
    }
    pairing.expiryTimer = this.timers.after(
      pairingLifetimeMs,
      () => {
        if (this.pairing !== pairing) return
        this.clearPairing()
        this.emitDeviceStatus()
      },
      { unref: true }
    )
    this.pairing = pairing
    this.emitDeviceStatus()
    return this.getStatus('')
  }

  public async disconnect(
    _request: ExternalAgentBridgeDeviceRequest
  ): Promise<ExternalAgentBridgeStatus> {
    await this.initialize()
    this.clearPairing()
    if (this.device) this.clearDeviceRuntime(this.device, '网页模型设备连接已断开。')
    await this.options.credentialStore?.clear()
    this.emitDeviceStatus()
    return this.getStatus('')
  }

  public dispose(): void {
    this.clearPairing()
    if (this.device) this.clearDeviceRuntime(this.device, '网页模型桥已关闭。')
    this.webSocketServer?.close()
    this.webSocketServer = null
    this.server?.close()
    this.server = null
    this.endpoint = null
    this.initialization = null
    this.options.disposeWebConversationTools?.()
    this.timers.dispose()
  }

  private createDeviceRuntime(credential: ExternalAgentBridgeCredential): BridgeDeviceRuntime {
    return {
      public: {
        ...credential.binding,
        appVersion: toNullable(this.options.appVersion?.trim()) ?? credential.binding.appVersion,
        appEdition: this.options.appEdition ?? credential.binding.appEdition,
        providerSnapshot: toNullable(credential.binding.providerSnapshot),
      },
      token: credential.token,
      socket: null,
      commandSequence: 0,
      commands: [],
      processedEventIds: new Set(),
      providerOwnedSurfaces: new Map(),
      lastError: null,
    }
  }

  private attachToolContract(
    device: BridgeDeviceRuntime,
    sessionId: string,
    binding: WebConversationBinding,
    toolCatalog: WebWireToolCatalogSnapshot
  ): { binding: WebConversationBinding; toolCatalog?: WebWireToolCatalogSnapshot } {
    const current = binding.toolContract
    const now = Date.now()
    const catalogMatches = current?.catalogRevision === toolCatalog.revision
    const nextTurnsSinceRefresh = (current?.turnsSinceRefresh ?? 0) + 1
    const needsRenewal =
      !catalogMatches ||
      current.needsRefresh ||
      now - current.renewedAt >= ToolContractRenewAfterMs ||
      nextTurnsSinceRefresh >= ToolContractRenewAfterTurns
    const contract = catalogMatches
      ? {
          ...current,
          ...(needsRenewal
            ? { renewedAt: now, turnsSinceRefresh: 0, needsRefresh: true }
            : { turnsSinceRefresh: nextTurnsSinceRefresh }),
        }
      : {
          id: createHash('sha256')
            .update(
              `velaros-tool-contract:${device.public.id}:${sessionId}:${toolCatalog.revision}`
            )
            .digest('base64url')
            .slice(0, 24),
          catalogRevision: toolCatalog.revision,
          renewedAt: now,
          acknowledgedAt: null,
          turnsSinceRefresh: 0,
          needsRefresh: true,
        }
    return {
      binding: { ...binding, toolContract: contract, updatedAt: now },
      ...(needsRenewal ? { toolCatalog } : {}),
    }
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
      server.on('clientError', (error, socket) => {
        this.log.debug('local bridge client disconnected during HTTP negotiation', error)
        if (!socket.destroyed) socket.destroy()
      })
      server.on('upgrade', (request, socket, head) => {
        // 浏览器扩展、开发探针或休眠恢复都可能在 Upgrade 过程中直接断开。
        // raw socket 在交给 `ws` 之前必须先有 error listener，否则 ECONNRESET 会升级为
        // Electron 主进程的 uncaught exception。
        socket.on('error', (error) =>
          this.log.debug('local bridge client disconnected during WebSocket upgrade', error)
        )
        const requestPath = request.url?.split('?', 1)[0] ?? '/'
        if (requestPath !== SocketPath || !isChromeExtensionOrigin(request.headers.origin)) {
          socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
          return
        }
        webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
          webSocketServer.emit('connection', webSocket, request)
        })
      })
      webSocketServer.on('error', (error) =>
        this.log.debug('local bridge WebSocket server error', error)
      )
      webSocketServer.on('connection', (socket) => this.acceptWebSocket(socket))
      const listening = await new Promise<boolean>((resolve) => {
        const onError = (error: NodeJS.ErrnoException) => {
          server.off('listening', onListening)
          if (error.code !== 'EADDRINUSE')
            this.log.debug('loopback bridge port unavailable', { port, error })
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
    let device: Nullable<BridgeDeviceRuntime> = null
    let processing = Promise.resolve()
    socket.on('message', (data, isBinary) => {
      processing = processing
        .then(async () => {
          device = await this.handleWebSocketMessage(socket, device, data, isBinary)
        })
        .catch((error) => {
          this.log.warn('extension WebSocket message failed', error)
          this.sendSocket(socket, {
            version: BridgeTransportProtocolVersion,
            type: 'error',
            code: error instanceof AppError ? error.code : 'UNKNOWN',
            error: AppError.getMessage(error),
          })
        })
    })
    socket.on('close', () => {
      if (!device || device.socket !== socket) return
      device.socket = null
      device.public.lastSeenAt = Date.now()
      this.emitDeviceStatus()
    })
    socket.on('error', (error) => this.log.debug('extension WebSocket closed with error', error))
  }

  private async handleWebSocketMessage(
    socket: WebSocket,
    currentDevice: Nullable<BridgeDeviceRuntime>,
    data: RawData,
    isBinary: boolean
  ): Promise<Nullable<BridgeDeviceRuntime>> {
    if (isBinary) throw new AppError('VALIDATION', '扩展不能向本地桥发送未声明的二进制帧。')
    let message: ReturnType<typeof parseExternalAgentBridgeClientMessage>
    try {
      message = parseExternalAgentBridgeClientMessage(JSON.parse(data.toString()))
    } catch (error) {
      throw new AppError('VALIDATION', 'WebSocket 消息不符合外部 Agent Bridge 协议。', error)
    }

    if (message.type === 'probe') {
      this.sendSocket(socket, {
        version: BridgeTransportProtocolVersion,
        type: 'hello',
        service: ExternalAgentBridgeProtocolDescriptor.service,
        protocol: BridgeTransportProtocolVersion,
        pairingAvailable: Boolean(this.pairing),
        deviceId: toNullable(this.device?.public.id),
      })
      return currentDevice
    }

    if (message.type === 'pair') {
      if (currentDevice) throw new AppError('CONFLICT', '当前 WebSocket 已经完成配对。')
      const result = await this.pairExtension(requireRecord(message))
      const device = this.device!
      this.attachSocket(device, socket)
      this.sendSocket(socket, {
        version: BridgeTransportProtocolVersion,
        type: 'paired',
        token: result.token,
        device: result.binding,
      })
      this.replayCommands(device, 0)
      return device
    }

    if (message.type === 'resume') {
      if (currentDevice) throw new AppError('CONFLICT', '当前 WebSocket 已经绑定。')
      const device = this.device
      if (
        !device ||
        !isNonBlankString(message.token) ||
        device.token !== message.token.trim() ||
        device.public.id !== message.deviceId
      ) {
        throw new AppError('PERMISSION', '设备桥恢复令牌无效。')
      }
      if (this.options.isAvailable && !this.options.isAvailable()) {
        throw new AppError('UNAVAILABLE', '当前账号或本地插件未启用网页 Agent 桥。')
      }
      await this.options.authorizeAccess?.()
      const requestedAfter = message.after
      if (requestedAfter < 0) {
        throw new AppError('VALIDATION', 'WebSocket 恢复序号超出当前命令范围。')
      }
      // Desktop 重启后内存中的命令序号从 0 开始；扩展保存的上一进程 ACK
      // 不能阻止设备令牌恢复，也不能让新进程的低序号命令被当成重复消息。
      const after = Math.min(requestedAfter, device.commandSequence)
      this.attachSocket(device, socket)
      this.sendSocket(socket, {
        version: BridgeTransportProtocolVersion,
        type: 'resumed',
        device: device.public,
        after,
      })
      this.replayCommands(device, after)
      return device
    }

    if (!currentDevice || currentDevice.socket !== socket) {
      throw new AppError('PERMISSION', 'WebSocket 尚未完成设备配对或恢复。')
    }
    currentDevice.public.lastSeenAt = Date.now()

    // `ping` 不带 `at`、`pong` 带——**这个不对称是刻意的，不是漏字段**（2026-08 查证定案）。
    //
    // 发送方在 sibling 仓 `VelarOS-Extension`（2026-07-24 拆出去的 MV3 扩展）：`background.js`
    // 的 `attachConnection` 挂了一条 20s `setInterval` 心跳，只发 `{version,type:'ping'}`；
    // 该仓 vendored 的 `protocol/external-agent-bridge.js` 逐字校验两种形状（ping 严格两键、
    // pong 严格三键），与本仓依赖的 `@velaros-ai/agent/protocol/external-agent-bridge` 的
    // zod `strictObject` 咬合。
    //
    // 判据：ping 是**纯心跳**——它唯一的副作用就是上面那句 `lastSeenAt = Date.now()`，而那一格
    // 必须用**宿主时钟**（客户端时钟不可信，且时钟偏移会让活性判定假死），所以客户端带一个 `at`
    // 不但没用还有害；pong 反过来是宿主向客户端**报自己的时钟**，字段因此只能长在这一侧。
    //
    // 已知欠账（登记，不是漏看）：扩展侧只校验 `pong.at` 不消费它——原本是留给 RTT/时钟偏移的
    // 口子。删它要跨三处（本仓 + Platform 协议单源 + 扩展仓）同批改并抬 transportVersion，
    // 收益为零，因此不动。协议单源在 Platform `packages/agent/src/protocol/external-agent-bridge.ts`。
    if (message.type === 'ping') {
      this.sendSocket(socket, {
        version: BridgeTransportProtocolVersion,
        type: 'pong',
        at: Date.now(),
      })
      return currentDevice
    }
    if (message.type === 'ack') {
      const sequence = message.sequence
      if (sequence < 0 || sequence > currentDevice.commandSequence) {
        throw new AppError('VALIDATION', 'WebSocket ACK 序号超出当前命令范围。')
      }
      currentDevice.commands = currentDevice.commands.filter(
        (command) => command.sequence > sequence
      )
      return currentDevice
    }
    if (message.type === 'event') {
      if (currentDevice.processedEventIds.has(message.eventId)) {
        this.sendSocket(socket, {
          version: BridgeTransportProtocolVersion,
          type: 'event_ack',
          eventId: message.eventId,
        })
        return currentDevice
      }
      await this.handleExtensionEvent(currentDevice, requireRecord(message.event))
      currentDevice.processedEventIds.add(message.eventId)
      if (currentDevice.processedEventIds.size > 256) {
        const oldest = currentDevice.processedEventIds.values().next().value
        if (oldest) currentDevice.processedEventIds.delete(oldest)
      }
      this.sendSocket(socket, {
        version: BridgeTransportProtocolVersion,
        type: 'event_ack',
        eventId: message.eventId,
      })
      return currentDevice
    }
    if (message.type === 'disconnect') {
      this.clearDeviceRuntime(currentDevice, '网页模型设备连接已断开。')
      await this.options.credentialStore?.clear()
      this.sendSocket(socket, { version: BridgeTransportProtocolVersion, type: 'disconnected' })
      this.emitDeviceStatus()
      return null
    }
    throw new AppError('VALIDATION', '未知的 WebSocket 消息。')
  }

  private attachSocket(device: BridgeDeviceRuntime, socket: WebSocket): void {
    if (device.socket && device.socket !== socket) device.socket.close(4001, 'replaced')
    device.socket = socket
    device.lastError = null
    device.public.lastSeenAt = Date.now()
    this.emitDeviceStatus()
  }

  private sendSocket(socket: Nullable<WebSocket>, message: Record<string, unknown>): void {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
  }

  private replayCommands(device: BridgeDeviceRuntime, after: number): void {
    for (const command of device.commands) {
      if (command.sequence > after) {
        this.sendSocket(device.socket, {
          version: BridgeTransportProtocolVersion,
          type: 'command',
          command,
        })
      }
    }
  }

  private async pairExtension(body: Record<string, unknown>): Promise<{
    token: string
    binding: ExternalAgentBridgeBinding
  }> {
    this.expirePairing()
    if (this.options.isAvailable && !this.options.isAvailable()) {
      throw new AppError('UNAVAILABLE', '当前账号或本地插件未启用网页 Agent 桥。')
    }
    await this.options.authorizeAccess?.()
    const request: ExtensionPairRequest = body
    if (this.pairingBlockedUntil > Date.now()) {
      throw new AppError('PERMISSION', '配对尝试过于频繁，请稍后再试。')
    }
    if (!this.pairing || !isString(request.code) || request.code.trim() !== this.pairing.code) {
      this.pairingFailureCount += 1
      if (this.pairingFailureCount >= 5) {
        this.pairingFailureCount = 0
        this.pairingBlockedUntil = Date.now() + 30_000
      }
      throw new AppError('PERMISSION', '配对码不正确。')
    }
    if (
      !isNonBlankString(request.provider) ||
      !/^[a-z0-9][a-z0-9._-]{0,63}$/u.test(request.provider.trim())
    )
      throw new AppError('VALIDATION', '网页模型厂商标识无效。')
    if (!isNonBlankString(request.tabUrl))
      throw new AppError('VALIDATION', '缺少网页模型页面信息。')
    let tabUrl: URL
    try {
      tabUrl = new URL(request.tabUrl.trim())
    } catch {
      throw new AppError('VALIDATION', '网页模型页面地址无效。')
    }
    if (tabUrl.protocol !== 'https:') {
      throw new AppError('PERMISSION', '只能配对使用 HTTPS 的网页模型页面。')
    }

    const now = Date.now()
    const token = randomBytes(32).toString('base64url')
    const binding: ExternalAgentBridgeBinding = {
      id: randomUUID(),
      provider: request.provider.trim(),
      appVersion: toNullable(this.options.appVersion?.trim()),
      appEdition: toNullable(this.options.appEdition),
      capabilities: normalizeWebConversationProviderCapabilities(request.capabilities),
      tabUrl: tabUrl.toString(),
      modelLabel: isString(request.modelLabel) ? toNullable(request.modelLabel.trim()) : null,
      providerSnapshot: normalizeWebConversationProviderSnapshot(
        request.providerSnapshot,
        request.provider.trim()
      ),
      connectedAt: now,
      lastSeenAt: now,
    }
    if (this.device) this.clearDeviceRuntime(this.device, '网页模型设备已重新配对。')
    this.device = this.createDeviceRuntime({ schemaVersion: 1, token, binding })
    await this.options.credentialStore?.save({ schemaVersion: 1, token, binding })
    this.clearPairing()
    this.pairingFailureCount = 0
    this.pairingBlockedUntil = 0
    this.emitDeviceStatus()
    return { token, binding }
  }

  private resolveDevice(): BridgeDeviceRuntime {
    if (!this.device) throw new AppError('NOT_FOUND', '尚未配对网页 Agent 桥设备。')
    return this.device
  }

  private enqueueCommand(
    device: BridgeDeviceRuntime,
    type: BridgeCommand['type'],
    payload: Record<string, unknown>
  ): void {
    const command = { sequence: ++device.commandSequence, type, payload }
    device.commands = [...device.commands, command].slice(-100)
    this.sendSocket(device.socket, {
      version: BridgeTransportProtocolVersion,
      type: 'command',
      command,
    })
  }

  private async handleExtensionEvent(
    device: BridgeDeviceRuntime,
    raw: Record<string, unknown>
  ): Promise<void> {
    const event: ExtensionEvent = raw
    device.public.lastSeenAt = Date.now()
    if (event.type === 'heartbeat') return
    if (event.type === 'page_state') {
      if (isNonBlankString(event.tabUrl)) {
        try {
          const tabUrl = new URL(event.tabUrl.trim())
          if (tabUrl.protocol === 'https:') device.public.tabUrl = tabUrl.toString()
        } catch (error) {
          this.log.debug('ignored invalid provider page URL telemetry', error)
          // 页面遥测不能用无效地址覆盖已经完成配对的可信地址。
        }
      }
      if (isString(event.modelLabel)) device.public.modelLabel = toNullable(event.modelLabel.trim())
      return
    }
    if (event.type === 'provider_snapshot') {
      const snapshot = normalizeWebConversationProviderSnapshot(
        event.snapshot,
        device.public.provider
      )
      if (!snapshot) throw new AppError('VALIDATION', '网页模型目录快照无效。')
      device.public.providerSnapshot = snapshot
      device.lastError = null
      if (isNonBlankString(event.tabUrl)) {
        try {
          const tabUrl = new URL(event.tabUrl.trim())
          if (tabUrl.protocol === 'https:') device.public.tabUrl = tabUrl.toString()
        } catch (error) {
          this.log.debug('ignored invalid provider snapshot URL telemetry', error)
          // 模型快照有效时继续接收，只忽略不可信的页面地址遥测。
        }
      }
      if (isString(event.modelLabel)) device.public.modelLabel = toNullable(event.modelLabel.trim())
      await this.options.credentialStore?.save({
        schemaVersion: 1,
        token: device.token,
        binding: device.public,
      })
      this.emitDeviceStatus()
      return
    }
    if (event.type === 'provider_workspace_catalog') {
      await this.sendProviderWorkspaceCatalog(device, event)
      return
    }
    if (event.type === 'provider_project_workspace_pick') {
      await this.pickProviderProjectWorkspace(device, event)
      return
    }
    if (event.type === 'provider_surface_prepare') {
      await this.prepareProviderOwnedSurface(device, event)
      return
    }
    if (event.type === 'provider_surface_state') {
      this.updateProviderOwnedSurface(device, event)
      return
    }
    if (event.type === 'provider_surface_transcript') {
      this.updateProviderOwnedSurfaceTranscript(device, event)
      return
    }
    if (event.type === 'provider_surface_tool_call') {
      await this.executeProviderOwnedSurfaceToolCall(device, event)
      return
    }
    if (event.type === 'provider_surface_release') {
      this.releaseProviderOwnedSurface(device, event.surfaceId)
      return
    }
    throw new AppError('VALIDATION', `未知的网页桥事件：${event.type}`)
  }

  private async resolveProviderWorkspaceCatalog(device: BridgeDeviceRuntime): Promise<{
    catalog: WebConversationWorkspaceCatalog
    targetsById: Map<string, ProviderWorkspaceTarget>
  }> {
    const resolvedTargets = (await this.options.resolveProviderWorkspaceTargets?.()) ?? []
    const targetMap = new Map(resolvedTargets.map((target) => [target.key, target]))
    for (const target of this.additionalProviderWorkspaceTargets.values())
      targetMap.set(target.key, target)
    const targets = [...targetMap.values()]
    const targetsById = new Map<string, ProviderWorkspaceTarget>()
    const workspaces = targets.slice(0, 128).map((target) => {
      const id = createHash('sha256')
        .update(`${device.token}\u0000${target.key}`)
        .digest('base64url')
        .slice(0, 32)
      targetsById.set(id, target)
      return {
        id,
        space: target.space,
        label: target.label.trim().slice(0, 160) || target.space,
        description: toNullable(target.description?.trim().slice(0, 240)),
      }
    })
    const revision = createHash('sha256')
      .update(JSON.stringify(workspaces))
      .digest('base64url')
      .slice(0, 20)
    return { catalog: { revision, workspaces }, targetsById }
  }

  private async sendProviderWorkspaceCatalog(
    device: BridgeDeviceRuntime,
    event: ExtensionEvent
  ): Promise<void> {
    const correlationId = requireBridgeString(event.correlationId, 'correlationId', 128)
    try {
      const { catalog } = await this.resolveProviderWorkspaceCatalog(device)
      this.enqueueCommand(device, 'provider_workspace_catalog', { correlationId, catalog })
    } catch (error) {
      this.enqueueCommand(device, 'provider_workspace_catalog', {
        correlationId,
        error: AppError.getMessage(error),
      })
    }
  }

  private async pickProviderProjectWorkspace(
    device: BridgeDeviceRuntime,
    event: ExtensionEvent
  ): Promise<void> {
    const correlationId = requireBridgeString(event.correlationId, 'correlationId', 128)
    try {
      const selectedTarget = (await this.options.pickProviderProjectWorkspace?.()) ?? null
      if (selectedTarget)
        this.additionalProviderWorkspaceTargets.set(selectedTarget.key, selectedTarget)
      const { catalog, targetsById } = await this.resolveProviderWorkspaceCatalog(device)
      const selectedWorkspaceBindingId = selectedTarget
        ? [...targetsById.entries()].find(([, target]) => target.key === selectedTarget.key)?.[0]
        : null
      this.enqueueCommand(device, 'provider_workspace_catalog', {
        correlationId,
        catalog,
        selectedWorkspaceBindingId,
        canceled: !selectedTarget,
      })
    } catch (error) {
      this.enqueueCommand(device, 'provider_workspace_catalog', {
        correlationId,
        error: AppError.getMessage(error),
      })
    }
  }

  /**
   * 为官网可见对话准备一个无界面的 Kernel 会话。
   *
   * 这里刻意不创建 ChatSession/Workspace；Renderer 只接收有界、只读的瞬态镜像。
   * surfaceId 只用于把官网同一条会话稳定映射到 ToolContext。
   */
  private appendRemoteMessage(
    runtime: ProviderOwnedSurfaceRuntime,
    message: Nullable<ExternalAgentRemoteMessage>
  ): void {
    if (!message) return
    const existingIndex = runtime.messages.findIndex((entry) => entry.id === message.id)
    if (existingIndex >= 0) runtime.messages[existingIndex] = message
    else runtime.messages.push(message)
    if (runtime.messages.length > MaxRemoteSessionMessages)
      runtime.messages.splice(0, runtime.messages.length - MaxRemoteSessionMessages)
    if (runtime.title.endsWith('远程会话') && message.role === 'user')
      runtime.title = remoteSessionTitle(message, this.device?.public.provider ?? 'ChatGPT')
  }

  private async prepareProviderOwnedSurface(
    device: BridgeDeviceRuntime,
    event: ExtensionEvent
  ): Promise<void> {
    const correlationId = requireBridgeString(event.correlationId, 'correlationId', 128)
    const surfaceId = requireBridgeString(event.surfaceId, 'surfaceId')
    try {
      const workspaceBindingId = optionalBridgeString(event.workspaceBindingId, 128)
      if (!workspaceBindingId) {
        this.releaseProviderOwnedSurface(device, surfaceId)
        this.enqueueCommand(device, 'provider_surface_contract', {
          correlationId,
          surfaceId,
          binding: null,
          toolCatalog: null,
          workspaceRequired: true,
        })
        return
      }
      const { targetsById } = await this.resolveProviderWorkspaceCatalog(device)
      const target = targetsById.get(workspaceBindingId)
      if (!target) throw new AppError('VALIDATION', '选择的 VelarOS 工作区已失效，请重新选择。')

      let runtime = device.providerOwnedSurfaces.get(surfaceId)
      const now = Date.now()
      const remoteMessage = normalizeRemoteMessage(event.message)
      if (!runtime) {
        if (device.providerOwnedSurfaces.size >= MaxProviderOwnedSurfaces) {
          const oldest = [...device.providerOwnedSurfaces.values()].sort(
            (left, right) => left.lastSeenAt - right.lastSeenAt
          )[0]
          if (oldest) this.releaseProviderOwnedSurface(device, oldest.surfaceId)
        }
        const kernelSessionId = `web-kernel:${createHash('sha256')
          .update(`${device.public.id}:${surfaceId}`)
          .digest('base64url')
          .slice(0, 32)}`
        runtime = {
          surfaceId,
          kernelSessionId,
          workspaceBindingId,
          workspaceTargetKey: target.key,
          binding: {
            ...createWebConversationBinding(device.public.provider, now, target.space),
            surfaceOwner: 'provider',
            providerConversationId: optionalBridgeString(event.providerConversationId),
            providerParentMessageId: optionalBridgeString(event.providerParentMessageId),
          },
          title: remoteSessionTitle(remoteMessage, device.public.provider),
          phase: 'running',
          messages: [],
          tools: [],
          createdAt: now,
          error: null,
          activeToolCallIds: new Set(),
          lastSeenAt: now,
        }
        this.appendRemoteMessage(runtime, remoteMessage)
        await this.options.bindProviderWorkspaceTarget?.({ sessionId: kernelSessionId, target })
        device.providerOwnedSurfaces.set(surfaceId, runtime)
      } else {
        if (runtime.workspaceTargetKey !== target.key && runtime.activeToolCallIds.size > 0)
          throw new AppError('BUSY', '当前工作区仍有工具正在执行，请完成后再切换。')
        if (runtime.workspaceTargetKey !== target.key) {
          this.options.disposeWebConversationToolSession?.(runtime.kernelSessionId)
          await this.options.bindProviderWorkspaceTarget?.({
            sessionId: runtime.kernelSessionId,
            target,
          })
          runtime.workspaceBindingId = workspaceBindingId
          runtime.workspaceTargetKey = target.key
          runtime.binding = {
            ...createWebConversationBinding(device.public.provider, now, target.space),
            surfaceOwner: 'provider',
            providerConversationId:
              optionalBridgeString(event.providerConversationId) ??
              runtime.binding.providerConversationId,
            providerParentMessageId:
              optionalBridgeString(event.providerParentMessageId) ??
              runtime.binding.providerParentMessageId,
          }
        }
        this.appendRemoteMessage(runtime, remoteMessage)
        runtime.phase = 'running'
        runtime.error = null
        runtime.lastSeenAt = now
        runtime.binding = {
          ...runtime.binding,
          surfaceOwner: 'provider',
          workspaceSpace: target.space,
          providerConversationId:
            optionalBridgeString(event.providerConversationId) ??
            runtime.binding.providerConversationId,
          providerParentMessageId:
            optionalBridgeString(event.providerParentMessageId) ??
            runtime.binding.providerParentMessageId,
          updatedAt: now,
        }
      }

      const catalog = await this.options.resolveWebConversationToolCatalog?.({
        sessionId: runtime.kernelSessionId,
        workspaceSpace: runtime.binding.workspaceSpace,
        readOnly: false,
      })
      let binding = runtime.binding
      let toolCatalog: WebWireToolCatalogSnapshot | undefined
      if (catalog) {
        const prepared = this.attachToolContract(device, runtime.kernelSessionId, binding, catalog)
        binding = prepared.binding
        toolCatalog = prepared.toolCatalog
        runtime.binding = binding
      }
      this.enqueueCommand(device, 'provider_surface_contract', {
        correlationId,
        surfaceId,
        workspaceBindingId: runtime.workspaceBindingId,
        binding,
        toolCatalog: toNullable(toolCatalog),
      })
      this.emitDeviceStatus()
    } catch (error) {
      const runtime = device.providerOwnedSurfaces.get(surfaceId)
      if (runtime) {
        runtime.phase = 'error'
        runtime.error = AppError.getMessage(error)
        runtime.lastSeenAt = Date.now()
        this.emitDeviceStatus()
      }
      this.enqueueCommand(device, 'provider_surface_contract', {
        correlationId,
        surfaceId,
        error: AppError.getMessage(error),
      })
    }
  }

  private updateProviderOwnedSurface(device: BridgeDeviceRuntime, event: ExtensionEvent): void {
    const surfaceId = requireBridgeString(event.surfaceId, 'surfaceId')
    const runtime = device.providerOwnedSurfaces.get(surfaceId)
    if (!runtime) return
    const now = Date.now()
    const contract = runtime.binding.toolContract
    runtime.lastSeenAt = now
    runtime.binding = {
      ...runtime.binding,
      providerConversationId:
        optionalBridgeString(event.providerConversationId) ??
        runtime.binding.providerConversationId,
      providerParentMessageId:
        optionalBridgeString(event.providerParentMessageId) ??
        runtime.binding.providerParentMessageId,
      toolContract:
        contract && event.contractAcknowledged === true
          ? { ...contract, acknowledgedAt: now, needsRefresh: false }
          : contract,
      updatedAt: now,
    }
    this.emitDeviceStatus()
  }

  private updateProviderOwnedSurfaceTranscript(
    device: BridgeDeviceRuntime,
    event: ExtensionEvent
  ): void {
    const surfaceId = requireBridgeString(event.surfaceId, 'surfaceId')
    const runtime = device.providerOwnedSurfaces.get(surfaceId)
    if (!runtime) return
    const now = Date.now()
    this.appendRemoteMessage(runtime, normalizeRemoteMessage(event.message))
    runtime.phase = normalizeRemoteSessionPhase(event.phase) ?? runtime.phase
    runtime.error = optionalBridgeString(event.error, 2_000)
    runtime.lastSeenAt = now
    runtime.binding = {
      ...runtime.binding,
      providerConversationId:
        optionalBridgeString(event.providerConversationId) ??
        runtime.binding.providerConversationId,
      providerParentMessageId:
        optionalBridgeString(event.providerParentMessageId) ??
        runtime.binding.providerParentMessageId,
      updatedAt: now,
    }
    this.emitDeviceStatus()
  }

  private startRemoteToolActivity(
    runtime: ProviderOwnedSurfaceRuntime,
    call: WebWireToolCallEnvelope
  ): void {
    const now = Date.now()
    const activity: ExternalAgentRemoteToolActivity = {
      toolCallId: call.toolCallId,
      toolName: call.toolName,
      input: boundedRemoteToolValue(call.input) as Record<string, unknown>,
      status: 'running',
      output: null,
      error: null,
      startedAt: now,
      finishedAt: null,
    }
    const index = runtime.tools.findIndex((entry) => entry.toolCallId === call.toolCallId)
    if (index >= 0) runtime.tools[index] = activity
    else runtime.tools.push(activity)
    if (runtime.tools.length > MaxRemoteSessionTools)
      runtime.tools.splice(0, runtime.tools.length - MaxRemoteSessionTools)
    runtime.phase = 'running'
    runtime.error = null
    runtime.lastSeenAt = now
  }

  private finishRemoteToolActivity(
    runtime: ProviderOwnedSurfaceRuntime,
    result: WebWireToolResultEnvelope
  ): void {
    const activity = runtime.tools.find((entry) => entry.toolCallId === result.toolCallId)
    if (!activity) return
    activity.status = result.status
    activity.output = boundedRemoteToolValue(result.output)
    activity.error = optionalBridgeString(result.error, 2_000)
    activity.finishedAt = Date.now()
    runtime.lastSeenAt = activity.finishedAt
  }

  private async executeProviderOwnedSurfaceToolCall(
    device: BridgeDeviceRuntime,
    event: ExtensionEvent
  ): Promise<void> {
    const correlationId = requireBridgeString(event.correlationId, 'correlationId', 128)
    const surfaceId = requireBridgeString(event.surfaceId, 'surfaceId')
    const call = normalizeWebWireToolCallEnvelope(event.call)
    const runtime = device.providerOwnedSurfaces.get(surfaceId)
    const contract = runtime?.binding.toolContract
    let result: WebWireToolResultEnvelope

    if (runtime) {
      this.startRemoteToolActivity(runtime, call)
      this.emitDeviceStatus()
    }

    if (!runtime) {
      result = {
        protocolVersion: WebConversationProtocolVersion,
        contractId: call.contractId,
        catalogRevision: call.catalogRevision,
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        status: 'denied',
        error: '官网 Kernel 会话已经释放，请在下一条消息重新建立工具契约。',
      }
    } else if (
      !contract ||
      call.contractId !== contract.id ||
      call.catalogRevision !== contract.catalogRevision
    ) {
      result = {
        protocolVersion: WebConversationProtocolVersion,
        contractId: call.contractId,
        catalogRevision: contract?.catalogRevision ?? call.catalogRevision,
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        status: 'denied',
        error: '工具调用使用了失效的官网 Kernel 契约，本次调用未执行。',
      }
      if (contract)
        runtime.binding = {
          ...runtime.binding,
          toolContract: { ...contract, needsRefresh: true },
          updatedAt: Date.now(),
        }
    } else if (runtime.activeToolCallIds.size > 0) {
      result = {
        protocolVersion: WebConversationProtocolVersion,
        contractId: call.contractId,
        catalogRevision: call.catalogRevision,
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        status: 'denied',
        error: '同一官网会话一次只能执行一个 VelarOS 工具。',
      }
    } else if (!this.options.executeWebConversationTool) {
      result = {
        protocolVersion: WebConversationProtocolVersion,
        contractId: call.contractId,
        catalogRevision: call.catalogRevision,
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        status: 'error',
        error: 'VelarOS Kernel 工具执行服务尚未就绪。',
      }
    } else {
      runtime.activeToolCallIds.add(call.toolCallId)
      runtime.lastSeenAt = Date.now()
      try {
        result = await this.options.executeWebConversationTool({
          sessionId: runtime.kernelSessionId,
          workspaceSpace: runtime.binding.workspaceSpace,
          readOnly: false,
          call,
          onProgress: (text) => {
            const detail = text.trim()
            if (!detail || !runtime.activeToolCallIds.has(call.toolCallId)) return
            this.enqueueCommand(device, 'provider_surface_tool_progress', {
              correlationId,
              surfaceId,
              toolCallId: call.toolCallId,
              toolName: call.toolName,
              text: detail,
            })
          },
        })
      } catch (error) {
        const appError = AppError.from(error)
        result = {
          protocolVersion: WebConversationProtocolVersion,
          contractId: call.contractId,
          catalogRevision: call.catalogRevision,
          toolCallId: call.toolCallId,
          toolName: call.toolName,
          status: appError.code === 'PERMISSION' ? 'denied' : 'error',
          error: appError.message,
        }
      } finally {
        runtime.activeToolCallIds.delete(call.toolCallId)
      }
    }

    if (runtime) {
      this.finishRemoteToolActivity(runtime, result)
      this.emitDeviceStatus()
    }

    this.enqueueCommand(device, 'provider_surface_tool_result', {
      correlationId,
      surfaceId,
      result,
    })
  }

  private releaseProviderOwnedSurface(device: BridgeDeviceRuntime, rawSurfaceId: unknown): void {
    const surfaceId = optionalBridgeString(rawSurfaceId)
    if (!surfaceId) return
    const runtime = device.providerOwnedSurfaces.get(surfaceId)
    if (!runtime) return
    device.providerOwnedSurfaces.delete(surfaceId)
    this.options.disposeWebConversationToolSession?.(runtime.kernelSessionId)
    this.emitDeviceStatus()
  }

  private clearDeviceRuntime(device: BridgeDeviceRuntime, reason: string): void {
    device.lastError = reason
    for (const surface of [...device.providerOwnedSurfaces.values()])
      this.releaseProviderOwnedSurface(device, surface.surfaceId)
    if (this.device === device) this.device = null
    if (device.socket?.readyState === WebSocket.OPEN) device.socket.close(1000, 'disconnected')
    device.socket = null
  }

  private expirePairing(): void {
    if (this.pairing && this.pairing.expiresAt <= Date.now()) this.clearPairing()
  }

  private clearPairing(): void {
    this.pairing?.expiryTimer?.cancel()
    this.pairing = null
  }

  private emitDeviceStatus(): void {
    this.emit({ type: 'status-changed', scope: 'device', sessionId: null })
  }

  private emit(event: ExternalAgentBridgeEvent): void {
    for (const listener of this.listeners) listener(event)
  }
}
