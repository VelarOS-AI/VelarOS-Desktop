import { BrowserWindow } from 'electron'

import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../ipc/Base'
import { typedIpc } from '../ipc/TypedIpc'

import type { DesktopUpdateService } from './DesktopUpdateService'

export class DesktopUpdateIpc extends IpcEndpoint {
  public constructor(private readonly service: DesktopUpdateService) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.App_GetUpdateState, () => this.service.getState())
    this.handleResult(IpcChannel.App_SetUpdateChannel, (_event, channel) =>
      this.service.setChannel(channel)
    )
    this.handleResult(IpcChannel.App_DownloadUpdate, () => this.service.downloadUpdate())
    this.handleResult(IpcChannel.App_RestartToUpdate, () => this.service.restartToUpdate())
    this.service.subscribe((state) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) {
          typedIpc.renderer.send(window.webContents, IpcChannel.App_UpdateStateChanged, state)
        }
      }
    })
  }
}
