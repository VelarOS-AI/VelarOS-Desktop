import { isString } from '@velaros-ai/core'

import {
  isDebugOnlySettingsTabRoute,
  isSettingsTabRouteId,
  resolveSettingsTabRoute,
  type SettingsTabRouteId,
  SettingsTabRouteIds,
  SettingsTabRouteRedirects,
} from '@velaros/ipc'

import type { MessageKey } from '@/i18n'

export type SettingsTab = SettingsTabRouteId

interface SettingsTabRouteDefinitionBase {
  value: SettingsTab
  labelKey: MessageKey
  debugOnly: boolean
}

/**
 * tab → 标签键。
 *
 * 闭集与顺序的权威在 `@velaros/ipc` 的 `SettingsTabRouteIds`（主进程也要按同一份判深链），
 * 本表只补渲染层独有的文案轴——`satisfies Record<SettingsTab, MessageKey>` 让**漏一个即编译红**，
 * 不会再出现"路由认得这个 tab、界面却没人渲染它"的半接线态。
 */
const SettingsTabLabelKeys = {
  preferences: 'settings.tabPreferences',
  system: 'settings.tabSystem',
  permissions: 'settings.tabPermissions',
  model: 'settings.tabModel',
  memory: 'settings.tabMemory',
  pet: 'settings.tabPet',
  skills: 'settings.tabSkills',
  agents: 'settings.tabAgents',
  plugins: 'settings.tabPlugins',
  connectors: 'settings.tabConnectors',
  extensions: 'settings.tabExtensions',
  tools: 'settings.tabTools',
  mods: 'settings.tabMods',
} as const satisfies Record<SettingsTab, MessageKey>

export const SettingsTabRouteDefinitions: readonly SettingsTabRouteDefinitionBase[] =
  SettingsTabRouteIds.map((value) => ({
    value,
    labelKey: SettingsTabLabelKeys[value],
    debugOnly: isDebugOnlySettingsTabRoute(value),
  }))

export const DefaultSettingsTab = 'preferences' satisfies SettingsTab

/** 领域闭集（= tab 值清单），供设置分区注册表校验声明领域。 */
export const SettingsDomainOrder = SettingsTabRouteDefinitions.map(
  (definition) => definition.value
) as readonly SettingsTab[]

/**
 * 允许零注册分区的领域。
 *
 * 只有**已重定向的旧 tab**——它们的分区都搬进「扩展」聚合页了，路由仍认（深链、书签、
 * 桌宠产品手册、hook 的 `navigate --tab`），但自己不再渲染任何东西，因此也不出现在 tab 条上
 * （可见性判据「有没有分区」自动把它们滤掉）。
 * 其余领域为空即 builtin 分区漏注册，注册表会当场抛错而不是渲染一个空白 tab；
 * 扩展区现在恒有总览分区，不再豁免。
 */
export const SettingsDomainsAllowedEmpty = Object.keys(
  SettingsTabRouteRedirects
) as readonly SettingsTab[]

/** 旧 tab → 现落点（「扩展」聚合页）。深链与页内跳转都要过这一层。 */
export { resolveSettingsTabRoute }

interface SettingsFocusTargetDefinitionBase {
  value: string
  tab: SettingsTab
}

export const SettingsFocusTargetDefinitions = [
  {
    value: 'provider',
    tab: 'model',
  },
] as const satisfies readonly SettingsFocusTargetDefinitionBase[]

export type SettingsFocusTarget = (typeof SettingsFocusTargetDefinitions)[number]['value']

/** 判定走路由契约单源（`@velaros/ipc`），不在渲染层再扫一遍本地数组。 */
export function isSettingsTab(value: LooseOptional<string>): value is SettingsTab {
  return isSettingsTabRouteId(value)
}

export function isSettingsFocusTarget(
  value: LooseOptional<string>
): value is SettingsFocusTarget {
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
