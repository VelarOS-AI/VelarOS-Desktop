import { timingSafeEqual } from 'node:crypto'

import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import { type RawData, WebSocket, WebSocketServer } from 'ws'

import { IpcChannel } from '@velaros/ipc'
import type { ChatStreamGapNotice } from '@velaros/ipc/sidecarChannelSchemas'
import { isSidecarPushChannel, SidecarPushSchemas } from '@velaros/ipc/sidecarChannelSchemas'

import type { SidecarChannelRouter } from './SidecarChannelRouter'
import type { SidecarEnvironment } from './SidecarEnvironment'

/**
 * sidecar-host 的传输适配器：一条回环 WebSocket 上的两层协议。
 *
 * **第一层是语言的**（`@velarscript/desktop` 的 handshake 一节，L3 规格 §3）。宿主开的每条
 * 连接——就绪探针与每次 `connect()`——都以恰好两帧开场：
 *
 * ```json
 * {"velar":"service-hello","token":"<VELAR_SERVICE_TOKEN>"}
 * {"velar":"service-ready"}
 * ```
 *
 * 端点在 loopback 上，机器上任何进程都能连，所以 token 就是这条通道认证的全部：token 不对
 * 的连接**不作答直接关**（答一句「token 错」等于给扫描者一个可区分的信号）。语言侧对未答
 * 的连接留 30s，服务侧对未发 hello 的连接同样留 30s。
 *
 * **第二层是产品的**（0002 规格 §3）。握手之后语言一个字都不读，信封是 Desktop 自己的：
 *
 * ```text
 * 请求  {id, channel, payload}
 * 响应  {id, ok, result | error}
 * 推送  {event, channel, payload}
 * ```
 *
 * channel 词汇 = 既有 `@velaros/ipc` 通道名原样，不改名即不漂移。
 */

/** 语言侧握手帧的判别字段名。 */
const VelarFrameKey = 'velar'
/** 宿主 → 服务的握手首帧类型。 */
const ServiceHelloFrame = 'service-hello'
/** 服务 → 宿主的握手应答帧类型。 */
const ServiceReadyFrame = 'service-ready'
/** 未完成握手的连接存活上限；与语言侧同为 30 秒。 */
const HandshakeDeadlineMs = 30_000
/** 单帧文本上限：回环通道上的请求载荷不该有兆级别的，超限即拒。 */
const MaxFrameBytes = 8 * 1024 * 1024

/**
 * 单条连接的**推送积压上限**（`ws` 的 `bufferedAmount`，字节）。
 *
 * 见 {@link SidecarTransport.push} 的背压一节。8 MB 与单帧上限同数量级：一条连接积到这个
 * 量级，说明对端已经不在读了（回环上正常的流事件是 KB 级、微秒级排空）。
 */
const MaxBufferedPushBytes = 8 * 1024 * 1024

/** 已完成握手的连接可以收到的服务端主动推送。 */
interface SidecarPushFrame {
  /** 事件名：`stream` = 流事件推送，`stream-gap` = 背压丢帧后的重放提示。 */
  readonly event: string
  readonly channel: string
  readonly payload: unknown
}

/**
 * 背压丢帧后发给对端的重放提示帧的事件名。
 *
 * 它的 `channel` 是 `chat:get-stream-snapshots`——**通道名就是解法**：收到它的壳应当按
 * 自己手上的 cursor 调那条通道补齐。这样这枚帧不需要额外的语义约定。
 */
const StreamGapEvent = 'stream-gap'

/** 一条连接的推送状态（背压记账）。 */
interface PushConnectionState {
  /** 当前是否处于「积压超限、暂停推送」态。 */
  backpressured: boolean
  /** 本次背压期间丢掉的帧数；排空后随提示帧一起交出。 */
  droppedFrames: number
  /** 本次背压期间被丢帧波及的会话（壳按它们补重放）。 */
  droppedSessionIds: Set<string>
}

/** 一帧已过校验的推送：发出去的文本，以及校验后的载荷（背压记账还要读它）。 */
interface SerializedPush {
  readonly text: string
  readonly payload: unknown
}

interface SidecarTransportOptions {
  readonly environment: SidecarEnvironment
  readonly router: SidecarChannelRouter
}

class SidecarTransport {
  private readonly log = Log.tag('SidecarTransport')
  private readonly router: SidecarChannelRouter
  private readonly environment: SidecarEnvironment
  private readonly server: WebSocketServer
  /** 已完成握手的连接；推送与收敛都按这张表走。值是该连接的背压记账。 */
  private readonly readyConnections = new Map<WebSocket, PushConnectionState>()
  /** 握手期限计时；进程收敛时随作用域一起释放。 */
  private readonly handshakeTimers = new TimerScope({ name: 'SidecarTransport.handshake' })
  private accepting = true
  private closeCompletion: Nullable<Promise<void>> = null
  private readonly requests = new Set<Promise<void>>()

  constructor(options: SidecarTransportOptions) {
    this.environment = options.environment
    this.router = options.router
    this.server = new WebSocketServer({
      host: options.environment.host,
      port: options.environment.port,
      maxPayload: MaxFrameBytes,
    })
  }

  /** 起服务端并等到真正 listening；端口被占等启动失败以 `AppError` 抛出。 */
  public listen(): Promise<void> {
    return new Promise((resolveListen, rejectListen) => {
      const onError = (error: Error): void => {
        rejectListen(
          new AppError(
            'NETWORK',
            `sidecar-host 无法在 ${this.environment.host}:${this.environment.port} 起 WebSocket 服务端。`,
            error
          )
        )
      }
      this.server.once('error', onError)
      this.server.once('listening', () => {
        this.server.off('error', onError)
        this.server.on('error', (error) => this.log.warn('websocket server error', { error }))
        this.server.on('connection', (socket) => this.acceptConnection(socket))
        resolveListen()
      })
    })
  }

  /**
   * 向所有已握手连接广播一帧推送。
   *
   * ## 出方向也校验
   * 与请求响应同一条判据：推送是产品对壳的契约面。载荷不合 `SidecarPushSchemas` 时**当场
   * 抛错**而不是照发——发出去的话，形状错误会在壳侧变成一次难查的渲染异常，而这里能点名
   * 是哪条通道的哪一格。未登记的推送通道同样拒绝（不静默透传）。
   *
   * ## 背压：有界，且丢帧可恢复
   * WebSocket 的 `send` 在对端不读时会**无界地攒在内核与 `ws` 的发送队列里**——一个卡住的
   * 壳能把 sidecar 的内存吃到 OOM，而流事件恰恰是全链路最高频的下行。所以每条连接都有一个
   * `bufferedAmount` 上限（{@link MaxBufferedPushBytes}）：
   *
   *  1. 超限 → **停止向这条连接推送**并记账（帧数 + 波及的会话 id）。其余连接不受影响。
   *  2. 排空到限下 → 先发一帧 `stream-gap`（channel = `chat:get-stream-snapshots`），
   *     再恢复推送。
   *
   * 丢帧之所以可以接受，是因为**推送不是唯一真值**：每一条 delta / event 在推送之前已经
   * 写进了 `ChatStreamSessionLog`（带单调 `sequence`），壳按 cursor 调 `chat:get-stream-snapshots`
   * 就能把缺口补齐——这正是快照通道存在的理由（断线重连与 HMR 走的是同一条路）。
   * 所以这里的选择不是「丢数据」和「不丢数据」，而是「有界内存 + 一条已有的补齐路」
   * 对「无界内存」。反过来若在这里阻塞等排空，一个不读的壳就能把整台执行卡死。
   */
  public push(frame: SidecarPushFrame): void {
    const { text, payload } = this.serializePush(frame)
    const sessionId = readPushSessionId(payload)
    for (const [socket, state] of this.readyConnections) {
      this.pushToConnection(socket, state, text, sessionId)
    }
  }

  /**
   * 校验一帧推送并折成线上文本。
   *
   * 广播与「只发给这一条连接」的提示帧走的是同一段校验（P2a-3）：**出方向的纪律不看收件人**。
   * 返回已校验的载荷是因为调用方还要读它（背压记账要点名会话）。
   */
  private serializePush(frame: SidecarPushFrame): SerializedPush {
    if (!isSidecarPushChannel(frame.channel))
      throw new AppError(
        'NOT_FOUND',
        `推送通道 ${frame.channel} 未在 sidecar-host 登记 zod；未登记的通道不下行。`,
        undefined,
        { channel: frame.channel }
      )

    const validated = SidecarPushSchemas[frame.channel].safeParse(frame.payload)
    if (!validated.success)
      throw new AppError(
        'VALIDATION',
        `推送通道 ${frame.channel} 的载荷不合契约。`,
        validated.error,
        { channel: frame.channel }
      )

    return { text: JSON.stringify({ ...frame, payload: validated.data }), payload: validated.data }
  }

  /** 单连接推送：先处理背压态，再决定发还是丢。 */
  private pushToConnection(
    socket: WebSocket,
    state: PushConnectionState,
    text: string,
    sessionId: Nullable<string>
  ): void {
    if (socket.bufferedAmount > MaxBufferedPushBytes) {
      if (!state.backpressured) {
        state.backpressured = true
        this.log.warn('push backpressure engaged; dropping frames until the peer drains', {
          bufferedAmount: socket.bufferedAmount,
          limit: MaxBufferedPushBytes,
        })
      }
      state.droppedFrames += 1
      if (sessionId) state.droppedSessionIds.add(sessionId)
      return
    }

    if (state.backpressured) {
      this.log.warn('push backpressure released; asking the peer to replay from snapshots', {
        droppedFrames: state.droppedFrames,
        sessions: state.droppedSessionIds.size,
      })
      // 先校验再发再清账：提示帧是壳补重放的唯一触发，把它拼错了发出去等于静默丢数据，
      // 所以它和流事件走同一段出方向校验（P2a-3）。清账放在发之后，万一校验抛了，
      // 这条连接仍然记着「还欠一次提示」，下一帧再试。
      const gap = this.serializePush(streamGapFrame(state.droppedFrames, state.droppedSessionIds))
      socket.send(gap.text)
      state.backpressured = false
      state.droppedFrames = 0
      state.droppedSessionIds.clear()
    }

    socket.send(text)
  }

  /**
   * 收敛：停止准入，等待在途请求写入及响应，再关闭连接与计时作用域。
   * 执行终态和恢复日志由组合根先收束，传输层在此之前继续承载最后的推送。
   */
  public close(): Promise<void> {
    this.stopAccepting()
    this.closeCompletion ??= Promise.resolve().then(async () => {
      await Promise.allSettled([...this.requests])
      this.handshakeTimers.dispose()
      for (const socket of this.readyConnections.keys()) socket.close(1001, 'sidecar-host shutting down')
      this.readyConnections.clear()
      await new Promise<void>((resolveClose) => {
        this.server.close(() => resolveClose())
        for (const client of this.server.clients) client.terminate()
      })
    })
    return this.closeCompletion
  }

  public stopAccepting(): void {
    this.accepting = false
  }

  /** 新连接：先挂握手期限，再等首帧。 */
  private acceptConnection(socket: WebSocket): void {
    if (!this.accepting) { socket.close(1001, 'sidecar-host shutting down'); return }
    let handshakeCompleted = false
    const deadline = this.handshakeTimers.after(
      HandshakeDeadlineMs,
      () => {
        if (handshakeCompleted) return
        this.log.warn('handshake deadline elapsed; closing connection')
        socket.close(1008, 'handshake deadline')
      },
      { label: 'handshake-deadline', unref: true }
    )

    socket.on('close', () => {
      deadline.cancel()
      this.readyConnections.delete(socket)
    })
    socket.on('error', (error) => this.log.warn('connection error', { error }))

    socket.on('message', (raw) => {
      if (handshakeCompleted) {
        const operation = this.handleRequestFrame(socket, raw)
        this.requests.add(operation)
        void operation.then(
          () => this.requests.delete(operation),
          (error: unknown) => {
            this.requests.delete(operation)
            this.log.warn('侧车请求回执发送失败', { error })
          }
        )
        return
      }

      if (!this.accepting) { socket.close(1001, 'sidecar-host shutting down'); return }
      if (!this.completeHandshake(socket, raw)) return
      handshakeCompleted = true
      deadline.cancel()
      this.readyConnections.set(socket, {
        backpressured: false,
        droppedFrames: 0,
        droppedSessionIds: new Set(),
      })
    })
  }

  /**
   * 处理握手首帧。
   *
   * 返回 false = 已经把连接关掉了。token 不对、帧不是 hello、帧不是 JSON —— 三种情况
   * 一律不作答直接关，理由同上（loopback 上任何进程都能连）。
   */
  private completeHandshake(socket: WebSocket, raw: RawData): boolean {
    const frame = parseJsonFrame(raw)
    if (!isPlainRecord(frame) || frame[VelarFrameKey] !== ServiceHelloFrame) {
      this.log.warn('first frame is not a service-hello; closing connection')
      socket.close(1008, 'expected service-hello')
      return false
    }

    const token = frame.token
    if (typeof token !== 'string' || !this.isIssuedToken(token)) {
      this.log.warn('service-hello carried an unexpected token; closing connection')
      socket.close(1008, 'invalid token')
      return false
    }

    socket.send(JSON.stringify({ [VelarFrameKey]: ServiceReadyFrame }))
    return true
  }

  /** 定长时间比较，避免 token 校验本身变成一条侧信道。 */
  private isIssuedToken(candidate: string): boolean {
    const expected = Buffer.from(this.environment.token, 'utf8')
    const actual = Buffer.from(candidate, 'utf8')
    if (expected.length !== actual.length) return false
    return timingSafeEqual(expected, actual)
  }

  /** 处理握手之后的产品信封。 */
  private async handleRequestFrame(socket: WebSocket, raw: RawData): Promise<void> {
    const frame = parseJsonFrame(raw)
    if (!isPlainRecord(frame)) {
      this.log.warn('request frame is not a JSON object; ignoring')
      return
    }

    const id = frame.id
    if (typeof id !== 'string' && typeof id !== 'number') {
      this.log.warn('request frame carries no usable id; ignoring')
      return
    }

    const channel = frame.channel
    if (typeof channel !== 'string') {
      await this.sendResponse(socket, { id, ok: false, error: serializeFailure(channelMissingError(), 'unknown') })
      return
    }

    try {
      if (!this.accepting) throw new AppError('UNAVAILABLE', 'Sidecar is shutting down.')
      const result = await this.router.dispatch(channel, normalizePayload(frame.payload))
      await this.sendResponse(socket, { id, ok: true, result })
    } catch (error) {
      this.log.warn('channel dispatch failed', { channel, error })
      await this.sendResponse(socket, { id, ok: false, error: serializeFailure(error, channel) })
    }
  }

  private async sendResponse(socket: WebSocket, frame: unknown): Promise<void> {
    if (socket.readyState !== WebSocket.OPEN) return
    await new Promise<void>((resolveSend, rejectSend) => {
      socket.send(JSON.stringify(frame), (error) => error ? rejectSend(error) : resolveSend())
    })
  }
}

/**
 * 背压排空后的重放提示帧（P2a-3）。
 *
 * 载荷按 `ChatStreamGapNotice` 写死在类型上——那个类型由 `SidecarPushSchemas` 登记的 zod 推导，
 * 所以 wire 权威改一个字段名，这里当场编译失败，而不是等到某天壳收到一帧读不懂的提示。
 */
function streamGapFrame(
  droppedFrames: number,
  sourceSessionIds: ReadonlySet<string>
): SidecarPushFrame {
  const payload: ChatStreamGapNotice = {
    droppedFrames,
    sourceSessionIds: [...sourceSessionIds],
  }
  return { event: StreamGapEvent, channel: IpcChannel.Chat_GetStreamSnapshots, payload }
}

/** 缺 `channel` 段的请求。 */
function channelMissingError(): AppError {
  return new AppError('VALIDATION', '请求信封缺少 channel 段。')
}

/**
 * 从已校验的推送载荷里读会话 id（两条流通道的信封都带 `sourceSessionId`）。
 *
 * 只用于背压丢帧的记账——「补哪几个会话的重放」。读不出来时答 null：那条帧照丢，
 * 提示帧照发，只是没法点名会话；壳退化成全量重放，仍然收敛。
 */
function readPushSessionId(payload: unknown): Nullable<string> {
  if (!isPlainRecord(payload)) return null
  const sessionId = payload.sourceSessionId
  return typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : null
}

/**
 * 载荷归一：`undefined`（信封里干脆没这个键）与 `null` 都是「无载荷」。
 *
 * JSON 里表达不出 `undefined`，所以无载荷通道的 zod schema 钉的是 `null`；这里把两种写法
 * 都折到 `null`，免得壳侧因为「有没有写 payload 键」拿到两种结果。
 */
function normalizePayload(payload: unknown): unknown {
  return payload === undefined ? null : payload
}

/** 把任意抛出物折成信封的 error 段（跨进程只传纯数据）。 */
function serializeFailure(error: unknown, channel: string): Record<string, unknown> {
  const appError = AppError.from(error, 'IPC')
  return { channel, code: appError.code, message: appError.message }
}

/** 帧解析：非文本或非 JSON 一律返回 null，由调用方决定怎么拒。 */
function parseJsonFrame(raw: RawData): unknown {
  try {
    return JSON.parse(raw.toString())
  } catch (error) {
    // 解析失败不是异常路径而是协议路径：调用方按「首帧不合法」或「忽略此帧」处理。
    void error
    return null
  }
}

/** 边界判定：帧必须是普通对象才谈得上读它的字段。 */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export {
  HandshakeDeadlineMs,
  MaxBufferedPushBytes,
  ServiceHelloFrame,
  ServiceReadyFrame,
  SidecarTransport,
  StreamGapEvent,
  streamGapFrame,
}
export type { SidecarPushFrame, SidecarTransportOptions }
