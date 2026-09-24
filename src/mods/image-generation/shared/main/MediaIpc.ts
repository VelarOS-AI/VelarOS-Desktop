import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../../../../main/platform/adapters/ipc'

import {
  getMediaGenerationCredentialStatus,
  saveMediaGenerationApiKey,
} from './MediaRuntime'

/** API key 明文只在 main handler 调用栈内存在，renderer 查询只得到配置状态。 */
export class MediaGenerationSettingsIpc extends IpcEndpoint {
  protected registerHandlers(): void {
    this.handleResult(IpcChannel.MediaGeneration_GetCredentialStatus, (_event, request) =>
      getMediaGenerationCredentialStatus(request.kind)
    )
    this.handleResult(IpcChannel.MediaGeneration_SetApiKey, (_event, request): void => {
      saveMediaGenerationApiKey(request.kind, request.provider, request.apiKey)
    })
  }
}
