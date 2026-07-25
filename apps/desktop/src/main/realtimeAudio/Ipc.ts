import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../ipc/Base'

import type { RealtimeAudioService } from './Service'

/** 哈基米实时语音 IPC：设置快照、更新和短期凭据签发。 */
export class RealtimeAudioIpc extends IpcEndpoint {
  constructor(private readonly service: RealtimeAudioService) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.RealtimeAudio_GetSettings, () => this.service.getSettings())
    this.handleResult(IpcChannel.RealtimeAudio_UpdateSettings, (_event, request) =>
      this.service.updateSettings(request)
    )
    this.handleResult(IpcChannel.RealtimeAudio_CreateClientSecret, (_event, request?) =>
      this.service.createClientSecret(request)
    )
    this.handleResult(IpcChannel.RealtimeAudio_CreateWebRtcCall, (_event, request) =>
      this.service.createWebRtcCall(request)
    )
  }
}
