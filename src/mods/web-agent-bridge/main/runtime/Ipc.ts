import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../../../../main/ipc/Base'
import { typedIpc } from '../../../../main/ipc/TypedIpc'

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
      this.service.disconnect(request)
    )
    this.service.subscribe((event) => {
      typedIpc.renderer.broadcast(IpcChannel.ExternalAgent_BridgeEvent, event)
    })
  }
}
