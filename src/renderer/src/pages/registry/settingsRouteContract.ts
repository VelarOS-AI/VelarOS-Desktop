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
 * 三类领域可以合法为空：
 *  - 已重定向的旧 tab：分区已经搬进「扩展」聚合页，路由只为深链 / 书签兼容而保留；
 *  - 官方 Mod 领域：只有对应 Mod 激活后才物化分区，停用时必须连 tab 一起消失；
 *  - 通用扩展领域：只有激活 Mod 把设置声明投到这里时才出现，不保留空壳页签。
 *
 * 其余领域为空即 builtin 分区漏注册，注册表仍会当场抛错而不是渲染一个空白 tab。
 */
export const RedirectedSettingsDomains = Object.keys(
  SettingsTabRouteRedirects
) as readonly SettingsTab[]

export const ConditionalSettingsDomains = [
  'system',
  'memory',
  'connectors',
  'extensions',
] as const satisfies readonly SettingsTab[]

export const SettingsDomainsAllowedEmpty: readonly SettingsTab[] = [
  ...RedirectedSettingsDomains,
  ...ConditionalSettingsDomains,
]

/** 旧 tab → 现落点（通用「扩展」页）。CLI 已恢复独立路由，不再经过重定向。 */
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
