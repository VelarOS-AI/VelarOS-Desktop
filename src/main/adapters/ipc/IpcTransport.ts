import type {
  IpcEventChannel,
  IpcEventPayload,
  IpcRequestArgs,
  IpcRequestChannel,
  IpcResponse,
} from '@velaros/ipc'
import type { BrowserWindow, IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron'
import { ipcMain } from 'electron'

import { logRuntime } from '@velaros-ai/velaros/core/logger'

import { listAppWindows } from '../windows/WindowIdentity'

/** Electron 通道注册返回当前所有者的释放回执，广播隔离单个窗口的销毁竞态。 */
export interface IpcTransportApi {
  readonly main: {
    handle<C extends IpcRequestChannel>(
      channel: C,
      listener: (
        event: IpcMainInvokeEvent,
        ...args: IpcRequestArgs<C>
      ) => IpcResponse<C> | Promise<IpcResponse<C>>
    ): () => void
    on<C extends IpcRequestChannel>(
      channel: C,
      listener: (event: IpcMainEvent, ...args: IpcRequestArgs<C>) => void | Promise<void>
    ): () => void
  }
  readonly renderer: {
    send<C extends IpcEventChannel>(
      sender: WebContents,
      channel: C,
      payload: IpcEventPayload<C>
    ): void
    broadcast<C extends IpcEventChannel>(channel: C, payload: IpcEventPayload<C>): void
  }
}
class IpcTransport implements IpcTransportApi {
  private readonly log = logRuntime.tag('IpcTransport')
  private readonly handlers = new Map<IpcRequestChannel, object>()

  public readonly main: IpcTransportApi['main'] = {
    handle: (channel, listener) => {
      const owner = {}
      // Electron 在冲突时抛出；只有注册成功才取得该通道的所有权。
      ipcMain.handle(channel, listener as (event: IpcMainInvokeEvent, ...args: any[]) => any)
      this.handlers.set(channel, owner)
      return () => {
        if (this.handlers.get(channel) !== owner) return
        ipcMain.removeHandler(channel)
        this.handlers.delete(channel)
      }
    },
    on: (channel, listener) => {
      const callback = listener as (event: IpcMainEvent, ...args: any[]) => void
      ipcMain.on(channel, callback)
      let active = true
      return () => {
        if (!active) return
        ipcMain.removeListener(channel, callback)
        active = false
      }
    },
  }

  public readonly renderer: IpcTransportApi['renderer'] = {
    send: (sender, channel, payload) => sender.send(channel, payload),
    broadcast: (channel, payload) => {
      // 浏览器后台页面装的是网页，不收应用消息。
      for (const window of listAppWindows()) {
        if (!this.isBroadcastTargetLive(window)) continue
        try {
          window.webContents.send(channel, payload)
        } catch (error) {
          this.log.debug('renderer broadcast target disappeared during send', {
            channel,
            webContentsId: window.webContents.id,
            error,
          })
        }
      }
    },
  }

  private isBroadcastTargetLive(window: BrowserWindow): boolean {
    try {
      if (window.isDestroyed() || window.webContents.isDestroyed()) return false
      const frame = window.webContents.mainFrame
      return !frame.isDestroyed() && !frame.detached
    } catch {
      // arch-guard:silent-catch-ok Electron 拆除窗口时原生 frame 可能已经失效。
      return false
    }
  }
}
export const typedIpc: IpcTransportApi = new IpcTransport()
