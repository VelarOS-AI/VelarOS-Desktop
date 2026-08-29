import type { DesktopUpdateChannel } from '@velaros/ipc'

export type SidebarEditionLabel = 'DEV' | 'STABLE' | 'PREVIEW'

/**
 * 侧栏展示构建身份，不允许本地开发被默认 stable 通道伪装成正式版。
 */
export function resolveSidebarEditionLabel(
  isDevelopment: boolean,
  channel: DesktopUpdateChannel
): SidebarEditionLabel {
  if (isDevelopment) return 'DEV'
  if (channel === 'canary') return 'PREVIEW'
  return 'STABLE'
}
