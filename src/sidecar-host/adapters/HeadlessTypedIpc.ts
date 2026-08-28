import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { IpcChannel, type IpcEventChannel, type IpcEventPayload } from '@velaros/ipc'

/**
 * `src/main/ipc/TypedIpc` 的 headless 替身（`build:sidecar` 打包时整模块换实现）。
 *
 * 0002 规格 §2 那张替身表里 `typed-ipc` 一行写的就是这件事：**transport 适配器,契约表原样复用**。
 * 换的是模块，不是调用点——`ChatStreamBridge` 里那两行 `typedIpc.renderer.send(...)` 一个字不动，
 * Electron 组合根照旧走 `@electron-toolkit/typed-ipc`，sidecar 走这里。这样两种宿主共享
 * 同一份流桥源码，「重放与 Electron 路等价」才是同一段代码跑出来的结论而不是两份实现的巧合。
 *
 * ## 上行只有一条路
 * ```
 * ChatStreamBridge.sendDelta / sendEvent
 *   → typedIpc.renderer.send(webContents, channel, envelope)   ← 本文件
 *   → pushSink({ event, channel, payload })
 *   → SidecarTransport.push → 已握手的连接
 * ```
 * `sender`（Electron 侧的 `WebContents`）在这里被丢弃：sidecar 没有窗口，推送面向的是
 * **全部已握手连接**。壳侧按信封里的 `sourceSessionId` 路由，与 renderer 侧同解。
 *
 * ## 两处刻意的具名拒绝
 *  - `main.handle` / `main.on`：请求入口在 sidecar 里是 `SidecarChannelRouter`，不是 ipcMain。
 *    有人在 sidecar 组合里 `new XxxIpc(...)` 就会当场炸——那正是该炸的地方（注册了也没人调）。
 *  - **未点亮的推送通道**：本波次只放行 `chat:stream-delta` / `chat:stream-event` 两条。
 *    静默丢弃会让「壳收不到某类事件」变成一片安静的正确；具名抛错让它在第一次触发时就现形。
 *    组合图里的推送方只有 `ChatStreamBridge`（只发这两条），所以这条严格性不会在流中途误伤。
 */

/** 本波次放行的推送通道闭集。 */
const LitPushChannels = new Set<string>([IpcChannel.Chat_StreamDelta, IpcChannel.Chat_StreamEvent])

/** 传输层推送帧（与 `transport.ts` 的 `SidecarPushFrame` 同形，此处不反向依赖它）。 */
interface HeadlessPushFrame {
  readonly event: string
  readonly channel: string
  readonly payload: unknown
}

/** 推送出口；由组合根在 transport 起听后装上。 */
type HeadlessPushSink = (frame: HeadlessPushFrame) => void

/** 流事件推送帧的 `event` 名；壳按它把帧与响应信封区分开。 */
const StreamPushEvent = 'stream'

const log = Log.tag('HeadlessTypedIpc')

let pushSink: Nullable<HeadlessPushSink> = null

/**
 * 装上推送出口。
 *
 * 组合期（域装配）早于 transport 起听，所以出口只能后装。装上之前的推送**丢弃并记账**而不是
 * 抛错：那一段窗口里根本不可能有执行在跑（通道路由尚未接客），一次警告足以暴露次序错乱。
 */
function attachHeadlessPushSink(sink: HeadlessPushSink): void {
  pushSink = sink
}

/** 收敛时摘掉出口，避免关站后仍往已关的连接写。 */
function detachHeadlessPushSink(): void {
  pushSink = null
}

function refuseIpcMainSymbol(symbol: string): never {
  throw new AppError(
    'PLATFORM',
    `${symbol} 在 headless sidecar-host 中不可用：请求入口是 SidecarChannelRouter（0002 规格 §3 的信封），` +
      '不是 Electron 的 ipcMain。IPC endpoint 注册类不属于 sidecar 组合图。',
    undefined,
    { symbol }
  )
}

function emit(channel: string, payload: unknown): void {
  if (!LitPushChannels.has(channel))
    throw new AppError(
      'NOT_FOUND',
      `推送通道 ${channel} 未在 sidecar-host 点亮。本波次（P2a-1）只推送 ${[...LitPushChannels].join('、')}；` +
        '点亮它的正确时机是补齐其 zod 与壳侧消费方的那一波。',
      undefined,
      { channel }
    )

  if (!pushSink) {
    log.warn('push sink not attached yet; dropping frame', { channel })
    return
  }

  pushSink({ event: StreamPushEvent, channel, payload })
}

/**
 * 与 `src/main/ipc/TypedIpc` 的 `typedIpc` 同形导出。
 *
 * 形状必须逐字段对齐（`main.handle` / `main.on` / `renderer.send` / `renderer.broadcast`），
 * 否则被替身的模块图里任何一处解构都会在打包期变成 undefined 调用。
 */
const typedIpc = {
  main: {
    handle: (): never => refuseIpcMainSymbol('typedIpc.main.handle'),
    on: (): never => refuseIpcMainSymbol('typedIpc.main.on'),
  },
  renderer: {
    /** `sender` 在 headless 下没有意义：推送面向全部已握手连接。 */
    send: <C extends IpcEventChannel>(
      _sender: unknown,
      channel: C,
      payload: IpcEventPayload<C>
    ): void => {
      emit(channel, payload)
    },
    broadcast: <C extends IpcEventChannel>(channel: C, payload: IpcEventPayload<C>): void => {
      emit(channel, payload)
    },
  },
} as const

export { attachHeadlessPushSink, detachHeadlessPushSink, LitPushChannels, StreamPushEvent, typedIpc }
export type { HeadlessPushFrame, HeadlessPushSink }
