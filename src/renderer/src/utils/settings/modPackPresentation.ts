import type { SettingsStatusTone } from '@velaros-ai/ui/product/layout/Settings'

import type { SystemModStatus } from '@velaros/ipc'

import type { MessageKey } from '@/i18n'

/**
 * Mod 四态的展示映射。文案与色调属于注册表实体；未来若增加第二个状态消费者，也必须复用
 * 这一份映射，避免同一状态在不同页面出现不同结论。
 */
export const ModStatusLabelKey: Record<SystemModStatus, MessageKey> = {
  active: 'settings.modsStatusActive',
  partial: 'settings.modsStatusPartial',
  rejected: 'settings.modsStatusRejected',
  inactive: 'settings.modsStatusInactive',
}

export const ModStatusTone: Record<SystemModStatus, SettingsStatusTone> = {
  active: 'success',
  partial: 'warning',
  rejected: 'danger',
  inactive: 'neutral',
}
