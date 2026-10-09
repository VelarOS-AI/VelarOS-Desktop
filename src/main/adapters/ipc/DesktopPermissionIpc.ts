import { IpcChannel } from '@velaros/ipc'

import type { DesktopPermissionServiceApi } from '../../application/services/DesktopPermissionService'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'

class DesktopPermissionIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly service: DesktopPermissionServiceApi) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.System_ListCapabilityPermissions, () =>
      this.service.listCapabilityPermissions()
    )
    this.handleResult(IpcChannel.System_RequestCapabilityPermission, (_event, request) =>
      this.service.requestCapabilityPermission(request.id)
    )
    this.handleResult(IpcChannel.System_RequestNotificationPermission, () =>
      this.service.requestNotificationPermission()
    )
  }
}

/** 系统授权交互的原生环境入口。 */
export function createDesktopPermissionIpc(service: DesktopPermissionServiceApi): IpcAdapter {
  return new DesktopPermissionIpc(service)
}
