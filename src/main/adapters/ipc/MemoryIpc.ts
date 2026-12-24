import { IpcChannel } from '@velaros/ipc'

import type { FeatureActivation } from '../../application/runtime/BuiltinFeatureAccess'
import type { MemoryServiceApi } from '../../application/services/MemoryService'

import { BuiltinFeatureIpc } from './BuiltinFeatureIpc'
import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'

/** 记忆管理按请求固定本机用户或成员范围及其提供方。 */
class MemoryIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly memory: MemoryServiceApi) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Memory_VerifyApiKey, (_event, apiKey) =>
      this.memory.verifyApiKey(apiKey)
    )
    this.handleResult(IpcChannel.Memory_ListEntries, (_event, request) =>
      this.memory.listEntries(request)
    )
    this.handleResult(IpcChannel.Memory_RemoveEntry, (_event, request) =>
      this.memory.removeEntry(request)
    )
  }
}

/** 记忆 IPC 由应用注册器统一安装和释放。 */
export function createMemoryIpc(memory: MemoryServiceApi, features: FeatureActivation): IpcAdapter {
  return new BuiltinFeatureIpc('memory', features, new MemoryIpc(memory))
}
