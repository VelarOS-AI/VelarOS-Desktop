import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../../../main/platform/adapters/ipc'

import { getWebSearchCredentialStatus, saveWebSearchApiKey } from './runtime'

/** API key 明文只在这个主进程 handler 的调用栈内存在，查询永远只回状态。 */
export class WebSearchSettingsIpc extends IpcEndpoint {
  protected registerHandlers(): void {
    this.handleResult(IpcChannel.WebSearch_GetCredentialStatus, () =>
      getWebSearchCredentialStatus()
    )
    this.handleResult(IpcChannel.WebSearch_SetApiKey, (_event, request): void => {
      saveWebSearchApiKey(request.provider, request.apiKey)
    })
  }
}
