import type { PluginPermissionId, PluginPermissionStatus } from '@velaros/ipc'
import type { SystemNotificationPermissionStatus } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { notificationSettingsUrl } from '../../domain/rules/PermissionsRules'

/** 系统设置入口和通知配置均由宿主注入。 */
export interface DesktopPermissionServiceOptions {
  platform: NodeJS.Platform
  isNotificationSupported(): boolean
  getNotificationPermissionStatus(): SystemNotificationPermissionStatus
  openExternal(url: string): Promise<void>
  capabilities?: {
    list(): ReadonlyArray<{ id: PluginPermissionId; plugin: string }>
    status(id: PluginPermissionId): PluginPermissionStatus['status']
    request(id: PluginPermissionId): Promise<void>
  }
}

/** 持有一次授权请求；并发点击共用系统交互回执。 */
export interface DesktopPermissionServiceApi {
  listCapabilityPermissions(): readonly PluginPermissionStatus[]
  requestCapabilityPermission(id: PluginPermissionId): Promise<PluginPermissionStatus>
  requestNotificationPermission(): Promise<SystemNotificationPermissionStatus>
}

export class DesktopPermissionService implements DesktopPermissionServiceApi {
  private notificationRequest?: Promise<SystemNotificationPermissionStatus>
  private readonly capabilityRequests = new Map<
    PluginPermissionId,
    Promise<PluginPermissionStatus>
  >()

  constructor(private readonly options: DesktopPermissionServiceOptions) {}

  public listCapabilityPermissions(): readonly PluginPermissionStatus[] {
    const declarations = this.options.capabilities?.list() ?? []
    return [...new Set(declarations.map((item) => item.id))].map((id) => ({
      id,
      // Windows 的桌面捕获与常规 UI Automation 无需单独的系统授权。
      status:
        this.options.platform === 'win32'
          ? 'granted'
          : (this.options.capabilities?.status(id) ?? 'unknown'),
      plugins: [
        ...new Set(declarations.filter((item) => item.id === id).map((item) => item.plugin)),
      ],
      canRequest: this.options.platform === 'darwin',
    }))
  }

  public requestCapabilityPermission(id: PluginPermissionId): Promise<PluginPermissionStatus> {
    const pending = this.capabilityRequests.get(id)
    if (pending) return pending
    const request = this.requestCapability(id).finally(() => this.capabilityRequests.delete(id))
    this.capabilityRequests.set(id, request)
    return request
  }

  private async requestCapability(id: PluginPermissionId): Promise<PluginPermissionStatus> {
    const permission = this.listCapabilityPermissions().find((item) => item.id === id)
    if (!permission || !permission.canRequest)
      throw new AppError('UNAVAILABLE', 'System permission settings are unavailable')
    if (permission.status !== 'granted') {
      await this.options.capabilities?.request(id)
    }
    if (this.options.capabilities?.status(id) !== 'granted') {
      const pane = id === 'screen-recording' ? 'Privacy_ScreenCapture' : 'Privacy_Accessibility'
      await this.options.openExternal(
        `x-apple.systempreferences:com.apple.preference.security?${pane}`
      )
    }
    return this.listCapabilityPermissions().find((item) => item.id === id)!
  }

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
