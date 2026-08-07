import type { SettingsStatusTone } from '@velaros-ai/ui/product/layout/Settings'

import type { SystemModStatus } from '@velaros/ipc'

import type { MessageKey } from '@/i18n'

/**
 * pack 四态的展示映射 —— **两个消费者共用一份**。
 *
 * 「官方插件」页的官方可选能力分区与 Mods 页渲染的是同一类实体（`SystemModPackDescriptor`），
 * 只是按 §12 的边界判据分给了两块版面；四态的文案与色调是这个实体的属性，不是某一页的口味。
 * 各写一份的下场是两页对「部分加载」显示不同的颜色。
 *
 * 出处：docs/mod-registry-settings-organization.md §12（官方插件 / 社区 Mod 边界判决）。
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
