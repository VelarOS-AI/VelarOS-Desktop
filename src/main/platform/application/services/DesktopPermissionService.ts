import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type {
  MicrophonePermissionStatus,
  ScreenRecordingPermissionStatus,
  SystemNotificationPermissionStatus,
} from '@velaros/ipc'

import { permissionSettingsUrl } from '../../domain/rules/PermissionsRules'

/** 原生探测、系统设置和通知配置均由宿主注入。 */
export interface DesktopPermissionServiceOptions {
  platform: NodeJS.Platform
  getMediaAccessStatus(kind: 'microphone' | 'screen'): MicrophonePermissionStatus
  askForMicrophoneAccess(): Promise<boolean>
  isTrustedAccessibilityClient(prompt: boolean): boolean
  triggerScreenCapturePermission(): Promise<void>
  isNotificationSupported(): boolean
  getNotificationPermissionStatus(): SystemNotificationPermissionStatus
  openExternal(url: string): Promise<void>
}

/** 持有一次授权请求；同一权限的并发点击共用系统交互回执。 */
export interface DesktopPermissionServiceApi {
  getMicrophonePermissionStatus(): MicrophonePermissionStatus
  requestMicrophonePermission(): Promise<MicrophonePermissionStatus>
  openMicrophoneSettings(): Promise<void>
  getScreenRecordingPermissionStatus(): ScreenRecordingPermissionStatus
  requestScreenRecordingPermission(): Promise<ScreenRecordingPermissionStatus>
  getAccessibilityPermissionStatus(): boolean
  requestAccessibilityPermission(): Promise<boolean>
  requestNotificationPermission(): Promise<SystemNotificationPermissionStatus>
}

export class DesktopPermissionService implements DesktopPermissionServiceApi {
  private readonly log = Log.tag('DesktopPermissions')
  private microphoneRequest?: Promise<MicrophonePermissionStatus>
  private screenRequest?: Promise<ScreenRecordingPermissionStatus>
  private accessibilityRequest?: Promise<boolean>
  private notificationRequest?: Promise<SystemNotificationPermissionStatus>

  constructor(private readonly options: DesktopPermissionServiceOptions) {}

  public getMicrophonePermissionStatus(): MicrophonePermissionStatus {
    if (!['darwin', 'win32'].includes(this.options.platform)) return 'granted'
    return this.options.getMediaAccessStatus('microphone')
  }

  public async openMicrophoneSettings(): Promise<void> {
    const url = permissionSettingsUrl(this.options.platform, 'microphone')
    if (!url) throw new AppError('PLATFORM', '当前系统不支持直接打开麦克风权限设置')
    await this.options.openExternal(url)
  }

  public requestMicrophonePermission(): Promise<MicrophonePermissionStatus> {
    this.microphoneRequest ??= Promise.resolve()
      .then(() => this.requestMicrophone())
      .finally(() => {
        this.microphoneRequest = undefined
      })
    return this.microphoneRequest
  }

  public getScreenRecordingPermissionStatus(): ScreenRecordingPermissionStatus {
    if (this.options.platform !== 'darwin') return 'granted'
    return this.options.getMediaAccessStatus('screen')
  }

  public requestScreenRecordingPermission(): Promise<ScreenRecordingPermissionStatus> {
    this.screenRequest ??= Promise.resolve()
      .then(() => this.requestScreenRecording())
      .finally(() => {
        this.screenRequest = undefined
      })
    return this.screenRequest
  }

  public getAccessibilityPermissionStatus(): boolean {
    if (this.options.platform !== 'darwin') return true
    try {
      return this.options.isTrustedAccessibilityClient(false)
    } catch (error) {
      // 维持现有产品探测回落；诊断中明确记录系统调用失败。
      this.log.warn('辅助功能权限探测失败', error)
      return true
    }
  }

  public requestAccessibilityPermission(): Promise<boolean> {
    this.accessibilityRequest ??= Promise.resolve()
      .then(() => this.requestAccessibility())
      .finally(() => {
        this.accessibilityRequest = undefined
      })
    return this.accessibilityRequest
  }

  public requestNotificationPermission(): Promise<SystemNotificationPermissionStatus> {
    this.notificationRequest ??= Promise.resolve()
      .then(async () => {
        const status = this.options.getNotificationPermissionStatus()
        if (status === 'granted') return status
        if (!this.options.isNotificationSupported()) return 'denied'
        const url = permissionSettingsUrl(this.options.platform, 'notifications')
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

  private async requestMicrophone(): Promise<MicrophonePermissionStatus> {
    const initial = this.getMicrophonePermissionStatus()
    if (initial === 'granted') return initial
    if (this.options.platform === 'darwin' && initial === 'not-determined') {
      if (await this.options.askForMicrophoneAccess()) return 'granted'
    }
    await this.tryOpenSettings('microphone')
    return this.getMicrophonePermissionStatus()
  }

  private async requestScreenRecording(): Promise<ScreenRecordingPermissionStatus> {
    const initial = this.getScreenRecordingPermissionStatus()
    if (initial === 'granted') return initial
    if (this.options.platform === 'darwin') {
      try {
        await this.options.triggerScreenCapturePermission()
      } catch (error) {
        this.log.warn('触发屏幕录制权限提示失败', error)
      }
    }
    await this.tryOpenSettings('screen')
    return this.getScreenRecordingPermissionStatus()
  }

  private async requestAccessibility(): Promise<boolean> {
    if (this.options.platform !== 'darwin') return true
    try {
      const trusted = this.options.isTrustedAccessibilityClient(true)
      if (!trusted) await this.tryOpenSettings('accessibility')
      return trusted
    } catch (error) {
      this.log.warn('请求辅助功能权限失败', error)
      return this.getAccessibilityPermissionStatus()
    }
  }

  private async tryOpenSettings(kind: 'microphone' | 'screen' | 'accessibility'): Promise<void> {
    const url = permissionSettingsUrl(this.options.platform, kind)
    if (!url) return
    try {
      await this.options.openExternal(url)
    } catch (error) {
      this.log.warn('打开系统权限设置失败', { kind, error })
    }
  }
}
