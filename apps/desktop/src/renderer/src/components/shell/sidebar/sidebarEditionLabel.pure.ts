import type { DesktopUpdateChannel } from '@velaros-ai/core/types'

type SidebarEditionChannel = DesktopUpdateChannel | 'beta' | 'test'

export type SidebarEditionLabel = 'DEV' | 'STABLE' | 'PREVIEW' | 'TEST'

/**
 * 侧栏展示构建身份，不允许本地开发被默认 stable 通道伪装成正式版。
 * beta/test 作为测试版展示兼容值保留；当前正式发布通道仍只有 stable/canary。
 */
export function resolveSidebarEditionLabel(
  isDevelopment: boolean,
  channel: SidebarEditionChannel
): SidebarEditionLabel {
  if (isDevelopment) return 'DEV'
  if (channel === 'canary') return 'PREVIEW'
  if (channel === 'beta' || channel === 'test') return 'TEST'
  return 'STABLE'
}
