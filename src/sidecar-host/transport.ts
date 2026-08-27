import { timingSafeEqual } from 'node:crypto'

import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import { type RawData, type WebSocket, WebSocketServer } from 'ws'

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

/** 已完成握手的连接可以收到的服务端主动推送。 */
interface SidecarPushFrame {
  /** 事件名（当前波次未使用；接口先在，避免下一波再改一次信封）。 */
  readonly event: string
  readonly channel: string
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
  /** 已完成握手的连接；推送与收敛都按这张表走。 */
  private readonly readyConnections = new Set<WebSocket>()
  /** 握手期限计时；进程收敛时随作用域一起释放。 */
  private readonly handshakeTimers = new TimerScope({ name: 'SidecarTransport.handshake' })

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

  /** 向所有已握手连接广播一帧推送。 */
  public push(frame: SidecarPushFrame): void {
    const text = JSON.stringify(frame)
    for (const socket of this.readyConnections) socket.send(text)
  }

  /**
   * 收敛：停止接新连接、关掉在途连接、释放计时作用域。
   *
   * SIGTERM 之后语言侧留 30s 才 SIGKILL；这里不等任何在途请求——它们全是读操作，
   * 半路丢弃不留下半截磁盘状态。
   */
  public close(): Promise<void> {
    this.handshakeTimers.dispose()
    for (const socket of this.readyConnections) socket.close(1001, 'sidecar-host shutting down')
    this.readyConnections.clear()

    return new Promise((resolveClose) => {
      this.server.close(() => resolveClose())
      for (const client of this.server.clients) client.terminate()
    })
  }

  /** 新连接：先挂握手期限，再等首帧。 */
  private acceptConnection(socket: WebSocket): void {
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
        void this.handleRequestFrame(socket, raw)
        return
      }

      if (!this.completeHandshake(socket, raw)) return
      handshakeCompleted = true
      deadline.cancel()
      this.readyConnections.add(socket)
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
      socket.send(
        JSON.stringify({ id, ok: false, error: serializeFailure(channelMissingError(), 'unknown') })
      )
      return
    }

    try {
      const result = await this.router.dispatch(channel, normalizePayload(frame.payload))
      socket.send(JSON.stringify({ id, ok: true, result }))
    } catch (error) {
      this.log.warn('channel dispatch failed', { channel, error })
      socket.send(JSON.stringify({ id, ok: false, error: serializeFailure(error, channel) }))
    }
  }
}

/** 缺 `channel` 段的请求。 */
function channelMissingError(): AppError {
  return new AppError('VALIDATION', '请求信封缺少 channel 段。')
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

export { HandshakeDeadlineMs, ServiceHelloFrame, ServiceReadyFrame, SidecarTransport }
export type { SidecarPushFrame, SidecarTransportOptions }
