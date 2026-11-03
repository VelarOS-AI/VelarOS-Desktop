import { isSettingsTabRouteId, type SettingsTabRouteId, SettingsTabRouteIds } from '@velaros/ipc'

import { isString } from '@velaros-ai/velaros/core'

import { type MessageKey } from '@/i18n/messages/index'

export type SettingsTab = SettingsTabRouteId

/**
 * tab → 标签键。
 *
 * 闭集与顺序的权威在 `@velaros/ipc` 的 `SettingsTabRouteIds`（主进程也要按同一份判深链），
 * 本表只补渲染层独有的文案轴——`satisfies Record<SettingsTab, MessageKey>` 让**漏一个即编译红**，
 * 不会再出现"路由认得这个 tab、界面却没人渲染它"的半接线态。
 */
const SettingsTabLabelKeys = {
  preferences: 'settings.tabPreferences',
  permissions: 'settings.tabPermissions',
  model: 'settings.tabModel',
  memory: 'settings.tabMemory',
  skills: 'settings.tabSkills',
  plugins: 'settings.tabPlugins',
} as const satisfies Record<SettingsTab, MessageKey>

export const SettingsTabRouteDefinitions: ReadonlyArray<{
  value: SettingsTab
  labelKey: MessageKey
}> = SettingsTabRouteIds.map((value) => ({ value, labelKey: SettingsTabLabelKeys[value] }))

export const DefaultSettingsTab = 'preferences' satisfies SettingsTab

const SettingsFocusTargetDefinitions = [
  {
    value: 'provider',
    tab: 'model',
  },
] as const satisfies ReadonlyArray<{ value: string; tab: SettingsTab }>

export type SettingsFocusTarget = (typeof SettingsFocusTargetDefinitions)[number]['value']

/** 判定走路由契约单源（`@velaros/ipc`），不在渲染层再扫一遍本地数组。 */
export function isSettingsTab(value: LooseOptional<string>): value is SettingsTab {
  return isSettingsTabRouteId(value)
}

export function isSettingsFocusTarget(value: LooseOptional<string>): value is SettingsFocusTarget {
  return (
    isString(value) &&
    SettingsFocusTargetDefinitions.some((definition) => definition.value === value)
  )
}

export function getSettingsTabForFocusTarget(focus: SettingsFocusTarget): SettingsTab {
  return (
    SettingsFocusTargetDefinitions.find((definition) => definition.value === focus)?.tab ??
    DefaultSettingsTab
  )
}
