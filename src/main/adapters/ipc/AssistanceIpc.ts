import { IpcChannel } from '@velaros/ipc'

import type { AssistanceServiceApi } from '../../application/services/AssistanceService'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'

class AssistanceIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly service: AssistanceServiceApi) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Chat_TranslateThinking, (_event, request) =>
      this.service.translateThinking(request)
    )
    this.handleResult(IpcChannel.Chat_GenerateSuggestions, (_event, request) =>
      this.service.generateSuggestions(request)
    )
  }
}

/** 辅助任务通道由应用的 IPC 注册器统一释放。 */
export function createAssistanceIpc(service: AssistanceServiceApi): IpcAdapter {
  return new AssistanceIpc(service)
}
