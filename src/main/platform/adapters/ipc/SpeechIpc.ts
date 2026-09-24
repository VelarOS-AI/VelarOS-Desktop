import { IpcChannel } from '@velaros/ipc'
import { IpcEndpoint, type IpcAdapter } from './'
import type { WhisperTranscriptionServiceApi } from '../../application/services/WhisperTranscriptionService'

class SpeechIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly service: WhisperTranscriptionServiceApi) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.System_TranscribeLocalSpeech, (_event, request) =>
      this.service.transcribe(request)
    )
  }
}

/** 转录通道随应用 IPC 注册器一起注册和释放。 */
export function createSpeechIpc(service: WhisperTranscriptionServiceApi): IpcAdapter {
  return new SpeechIpc(service)
}
