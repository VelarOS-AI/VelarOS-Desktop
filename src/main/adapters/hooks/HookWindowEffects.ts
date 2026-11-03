import type { IpcEventChannel, IpcEventPayload } from '@velaros/ipc'
import type { BrowserWindow } from 'electron'

import { AppError } from '@velaros-ai/velaros/core/error'

import type { SessionLease } from '../../domain/types/AccountTypes'
import { type IpcTransportApi } from '../ipc/IpcTransport'

import type { HookBridgeApi } from './HookBridge'

/** Hook 的窗口副作用入口，持有同一桥接生命周期与发送端口。 */
export class HookWindowEffects {
  constructor(
    private readonly bridge: HookBridgeApi,
    private readonly renderer: Pick<IpcTransportApi['renderer'], 'send'>
  ) {}

  public assert(window: BrowserWindow, authorization: SessionLease): void {
    authorization.assertCurrent()
    if (this.bridge.isClosed) throw new AppError('UNAVAILABLE', 'Hook window commands are closed.')
    if (window.isDestroyed() || window.webContents.isDestroyed())
      throw new AppError('UNAVAILABLE', 'The hook window has been destroyed.')
  }

  public send<C extends IpcEventChannel>(
    window: BrowserWindow,
    authorization: SessionLease,
    channel: C,
    payload: IpcEventPayload<C>
  ): void {
    this.assert(window, authorization)
    this.renderer.send(window.webContents, channel, payload)
  }
}
