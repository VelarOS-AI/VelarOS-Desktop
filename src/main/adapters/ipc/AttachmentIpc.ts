import { IpcChannel } from '@velaros/ipc'

import type { AttachmentServiceApi } from '../../application/services/AttachmentService'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'

class AttachmentIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly service: AttachmentServiceApi) {
    super()
  }
  protected registerHandlers(): void {
    this.handleResult(IpcChannel.System_ReadLocalAttachmentFile, (_event, request) =>
      this.service.read(request)
    )
  }
}

/** 附件文件操作由应用 IPC 生命周期管理。 */
export function createAttachmentIpc(service: AttachmentServiceApi): IpcAdapter {
  return new AttachmentIpc(service)
}
