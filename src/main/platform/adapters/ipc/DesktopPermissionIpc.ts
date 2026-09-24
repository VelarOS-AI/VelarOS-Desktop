import { IpcChannel } from '@velaros/ipc'
import { IpcEndpoint, type IpcAdapter } from './'
import type { DesktopPermissionServiceApi } from '../../application/services/DesktopPermissionService'

class DesktopPermissionIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly service: DesktopPermissionServiceApi) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.System_OpenMicrophoneSettings, () =>
      this.service.openMicrophoneSettings()
    )
    this.handleResult(IpcChannel.System_GetMicrophonePermissionStatus, () =>
      this.service.getMicrophonePermissionStatus()
    )
    this.handleResult(IpcChannel.System_RequestMicrophonePermission, () =>
      this.service.requestMicrophonePermission()
    )
    this.handleResult(IpcChannel.System_RequestNotificationPermission, () =>
      this.service.requestNotificationPermission()
    )
    this.handleResult(IpcChannel.System_GetScreenRecordingPermissionStatus, () =>
      this.service.getScreenRecordingPermissionStatus()
    )
    this.handleResult(IpcChannel.System_RequestScreenRecordingPermission, () =>
      this.service.requestScreenRecordingPermission()
    )
    this.handleResult(IpcChannel.System_GetAccessibilityPermissionStatus, () =>
      this.service.getAccessibilityPermissionStatus()
    )
    this.handleResult(IpcChannel.System_RequestAccessibilityPermission, () =>
      this.service.requestAccessibilityPermission()
    )
  }
}

/** 系统授权交互的原生环境入口。 */
export function createDesktopPermissionIpc(service: DesktopPermissionServiceApi): IpcAdapter {
  return new DesktopPermissionIpc(service)
}
