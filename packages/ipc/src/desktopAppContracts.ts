/** Desktop 窗口与更新的请求、状态合同。 */
import type { AppBrowserPreviewWindowIdentity } from './browserPreviewContracts'
import type { DesktopUpdateChannel, DesktopUpdatePolicy } from './desktopConfigContracts'
import type { AppLocale } from './protocol'

export interface AppOpenSettingsWindowRequest {
  tab?: string
  focus?: string
  request?: number
}

type DesktopUpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'retrying'
  | 'verifying'
  | 'preparing'
  | 'paused'
  | 'downloaded'
  | 'error'

export interface DesktopUpdateState {
  revision: number
  phase: DesktopUpdatePhase
  channel: DesktopUpdateChannel
  currentVersion: string
  updatePolicy?: DesktopUpdatePolicy
  targetVersion?: string
  percent?: number
  transferredBytes?: number
  totalBytes?: number
  bytesPerSecond?: number
  retryAttempt?: number
  error?: string
}

export interface AppBrowserPreviewWindowRequest extends AppBrowserPreviewWindowIdentity {
  title: string
  locale: AppLocale
}

export interface AppBrowserPreviewWindowMoveRequest {
  x: number
  y: number
}
