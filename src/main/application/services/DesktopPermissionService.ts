import type { SystemNotificationPermissionStatus } from '@velaros/ipc'

import { AppError } from '@velaros-ai/core/error'

import { notificationSettingsUrl } from '../../domain/rules/PermissionsRules'

/** 系统设置入口和通知配置均由宿主注入。 */
export interface DesktopPermissionServiceOptions {
  platform: NodeJS.Platform
  isNotificationSupported(): boolean
  getNotificationPermissionStatus(): SystemNotificationPermissionStatus
  openExternal(url: string): Promise<void>
}

/** 持有一次授权请求；并发点击共用系统交互回执。 */
export interface DesktopPermissionServiceApi {
  requestNotificationPermission(): Promise<SystemNotificationPermissionStatus>
}

export class DesktopPermissionService implements DesktopPermissionServiceApi {
  private notificationRequest?: Promise<SystemNotificationPermissionStatus>

  constructor(private readonly options: DesktopPermissionServiceOptions) {}

  public requestNotificationPermission(): Promise<SystemNotificationPermissionStatus> {
    this.notificationRequest ??= Promise.resolve()
      .then(async () => {
        const status = this.options.getNotificationPermissionStatus()
        if (status === 'granted') return status
        if (!this.options.isNotificationSupported()) return 'denied'
        const url = notificationSettingsUrl(this.options.platform)
        if (!url) throw new AppError('PLATFORM', '当前系统不支持直接打开系统通知权限设置')
        await this.options.openExternal(url)
        // 打开面板并不是授权结果；回执仍使用当前已知状态。
        return this.options.getNotificationPermissionStatus()
      })
      .finally(() => {
        this.notificationRequest = undefined
      })
    return this.notificationRequest
  }
}
