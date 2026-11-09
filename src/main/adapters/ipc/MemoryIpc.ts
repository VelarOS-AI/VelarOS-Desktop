import { IpcChannel } from '@velaros/ipc'

import type { MemoryServiceApi } from '../../application/services/MemoryService'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'

/** 人员记忆设置：只访问本次明确选择的提供方与人员。 */
class MemoryIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly memory: MemoryServiceApi) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Memory_ListEntries, (_event, request) =>
      this.memory.listEntries(request)
    )
    this.handleResult(IpcChannel.Memory_RemoveEntry, (_event, request) =>
      this.memory.removeEntry(request)
    )
  }
}

/** 记忆 IPC 由应用注册器统一安装和释放。 */
export function createMemoryIpc(memory: MemoryServiceApi): IpcAdapter {
  return new MemoryIpc(memory)
}
