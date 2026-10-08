import { IpcChannel } from '@velaros/ipc'

import type { MemoryServiceApi } from '../../application/services/MemoryService'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'

/** 长期记忆设置页：列出有记忆的作用域、看作用域里的条目、删一条。 */
class MemoryIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly memory: MemoryServiceApi) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Memory_ListScopes, () => this.memory.listScopes())
    this.handleResult(IpcChannel.Memory_ListEntries, (_event, request) =>
      this.memory.listEntries(request.scope)
    )
    this.handleResult(IpcChannel.Memory_RemoveEntry, (_event, request) =>
      this.memory.removeEntry(request.scope, request.id)
    )
  }
}

/** 记忆 IPC 由应用注册器统一安装和释放。 */
export function createMemoryIpc(memory: MemoryServiceApi): IpcAdapter {
  return new MemoryIpc(memory)
}
