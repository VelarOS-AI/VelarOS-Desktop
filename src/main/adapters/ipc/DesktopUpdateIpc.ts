import { IpcChannel } from '@velaros/ipc'

import type { DesktopUpdateServiceApi } from '../../application/services/DesktopUpdateService'

import { type IpcAdapter } from './IpcEndpoint'
import { IpcEndpoint } from './IpcEndpoint'
import { typedIpc } from './IpcTransport'

class DesktopUpdateIpc extends IpcEndpoint implements IpcAdapter {
  public constructor(private readonly service: DesktopUpdateServiceApi) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.App_GetUpdateState, () => this.service.getState())
    this.handleResult(IpcChannel.App_SetUpdateChannel, (_event, channel) =>
      this.service.setChannel(channel)
    )
    this.handleResult(IpcChannel.App_CheckForUpdates, () => this.service.checkForUpdates())
    this.handleResult(IpcChannel.App_DownloadUpdate, () => this.service.downloadUpdate())
    this.handleResult(IpcChannel.App_PauseUpdate, () => this.service.pauseUpdate())
    this.handleResult(IpcChannel.App_RestartToUpdate, () => this.service.restartToUpdate())
    this.onRelease(
      this.service.subscribe((state) => {
        typedIpc.renderer.broadcast(IpcChannel.App_UpdateStateChanged, state)
      })
    )
  }
}

/** 更新状态订阅与 IPC 注册共享释放回执。 */
export function createDesktopUpdateIpc(service: DesktopUpdateServiceApi): IpcAdapter {
  return new DesktopUpdateIpc(service)
}
