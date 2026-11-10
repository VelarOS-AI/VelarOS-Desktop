import { IpcChannel } from '@velaros/ipc'

import type { ProjectDirectoryStoreApi } from '../../infrastructure/storage/ProjectDirectoryStore'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'

class StorageIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly projects: ProjectDirectoryStoreApi) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Project_CreateDirectory, (_event, request) =>
      this.projects.create(request.name)
    )
  }
}

/** 产品目录创建通道独立于业务 Mod 的加载状态。 */
export function createStorageIpc(projects: ProjectDirectoryStoreApi): IpcAdapter {
  return new StorageIpc(projects)
}
