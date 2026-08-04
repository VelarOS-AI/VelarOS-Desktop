import { IpcEmitter, IpcListener } from '@electron-toolkit/typed-ipc/main'
import { logRuntime } from '@velaros-ai/core/logger'
import { BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron'

import type {
  IpcEventChannel,
  IpcEventPayload,
  IpcRequestArgs,
  IpcRequestChannel,
  IpcResponse,
  IpcToolkitMainEvents,
  IpcToolkitRendererEvents,
} from '@velaros/ipc'

type TypedMainHandle = <C extends IpcRequestChannel>(
  channel: C,
  listener: (
    event: IpcMainInvokeEvent,
    ...args: IpcRequestArgs<C>
  ) => IpcResponse<C> | Promise<IpcResponse<C>>
) => void

type TypedMainOn = <C extends IpcRequestChannel>(
  channel: C,
  listener: (event: IpcMainEvent, ...args: IpcRequestArgs<C>) => void | Promise<void>
) => void

type TypedRendererSend = <C extends IpcEventChannel>(
  sender: WebContents,
  channel: C,
  payload: IpcEventPayload<C>
) => void

type TypedRendererBroadcast = <C extends IpcEventChannel>(
  channel: C,
  payload: IpcEventPayload<C>
) => void

const mainIpcListener = new IpcListener<IpcToolkitMainEvents>()
const rendererIpcEmitter = new IpcEmitter<IpcToolkitRendererEvents>()
const packageMainHandle = mainIpcListener.handle.bind(mainIpcListener) as (
  channel: string,
  listener: (event: IpcMainInvokeEvent, ...args: any[]) => any
) => void
const packageMainOn = mainIpcListener.on.bind(mainIpcListener) as (
  channel: string,
  listener: (event: IpcMainEvent, ...args: any[]) => void | Promise<void>
) => void
const packageRendererSend = rendererIpcEmitter.send.bind(rendererIpcEmitter) as (
  sender: WebContents,
  channel: string,
  ...args: any[]
) => void
const log = logRuntime.tag('TypedIpc')

function isRendererBroadcastTargetLive(window: BrowserWindow): boolean {
  try {
    if (window.isDestroyed() || window.webContents.isDestroyed()) return false
    const mainFrame = window.webContents.mainFrame
    return !mainFrame.isDestroyed() && !mainFrame.detached
  } catch {
    // arch-guard:silent-catch-ok Electron teardown can invalidate the native frame between reads.
    return false
  }
}

const typedIpc = {
  main: {
    handle: ((channel, listener) => {
      packageMainHandle(
        channel,
        listener as (event: IpcMainInvokeEvent, ...args: any[]) => any
      )
    }) satisfies TypedMainHandle,
    on: ((channel, listener) => {
      packageMainOn(channel, listener as (event: IpcMainEvent, ...args: any[]) => void)
    }) satisfies TypedMainOn,
  },
  renderer: {
    send: ((sender, channel, payload) => {
      packageRendererSend(sender, channel, payload)
    }) satisfies TypedRendererSend,
    /** 向全部存活窗口广播同一事件：全仓「遍历窗口发 IPC」复制块的唯一实现。 */
    broadcast: ((channel, payload) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!isRendererBroadcastTargetLive(window)) continue
        try {
          packageRendererSend(window.webContents, channel, payload)
        } catch (error) {
          // 存活检查与 send 不是原子操作：reload/quit 会在两者之间拆掉 WebFrameMain。
          // broadcast 是多接收方通知，单个窗口的 teardown 不能打断其余接收方或清理链路。
          log.debug('renderer broadcast target disappeared during send', {
            channel,
            webContentsId: window.webContents.id,
            error,
          })
        }
      }
    }) satisfies TypedRendererBroadcast,
  },
} as const

export { typedIpc }
