import { BrowserWindow } from 'electron'

import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../ipc/Base'
import { typedIpc } from '../ipc/TypedIpc'

import type { ExternalAgentBridgeService } from './ExternalAgentBridgeService'

export class ExternalAgentBridgeIpc extends IpcEndpoint {
  constructor(private readonly service: ExternalAgentBridgeService) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.ExternalAgent_GetStatus, (_event, request) =>
      this.service.getStatus(request.sessionId)
    )
    this.handleResult(IpcChannel.ExternalAgent_StartPairing, (_event, request) =>
      this.service.startPairing(request)
    )
    this.handleResult(IpcChannel.ExternalAgent_Disconnect, (_event, request) =>
      this.service.disconnect(request.sessionId)
    )
    this.service.subscribe((event) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed())
          typedIpc.renderer.send(window.webContents, IpcChannel.ExternalAgent_BridgeEvent, event)
      }
    })
  }
}
