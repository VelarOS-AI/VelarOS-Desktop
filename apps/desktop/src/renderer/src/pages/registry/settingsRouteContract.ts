import { isString } from '@velaros-ai/core'

import type { MessageKey } from '@/i18n'

interface SettingsTabRouteDefinitionBase {
  value: string
  labelKey: MessageKey
  debugOnly?: boolean
}

export const SettingsTabRouteDefinitions = [
  {
    value: 'system',
    labelKey: 'settings.tabSystem',
  },
  {
    value: 'permissions',
    labelKey: 'settings.tabPermissions',
  },
  {
    value: 'model',
    labelKey: 'settings.tabModel',
  },
  {
    value: 'memory',
    labelKey: 'settings.tabMemory',
  },
  {
    value: 'skills',
    labelKey: 'settings.tabSkills',
  },
  {
    value: 'agents',
    labelKey: 'settings.tabAgents',
  },
  {
    value: 'plugins',
    labelKey: 'settings.tabPlugins',
  },
  {
    value: 'connectors',
    labelKey: 'settings.tabConnectors',
  },
  {
    // 扩展区：mod 设置声明没给领域提示（或给了闭集外的值）时的落点。
    // 蓝图 §3.5 修订第 2 条「装了才出现」——零贡献时本 tab 不渲染（见
    // SettingsDomainsAllowedEmpty 与 getVisibleSettingsTabDefinitions）。
    value: 'extensions',
    labelKey: 'settings.tabExtensions',
  },
  {
    value: 'tools',
    labelKey: 'settings.tabTools',
    debugOnly: true,
  },
  {
    // mod 注册表按蓝图 §3.5 走开发者视图：普通设置页不强加 mod 心智。
    value: 'mods',
    labelKey: 'settings.tabMods',
    debugOnly: true,
  },
] as const satisfies readonly SettingsTabRouteDefinitionBase[]

export type SettingsTab = (typeof SettingsTabRouteDefinitions)[number]['value']

export const DefaultSettingsTab = 'system' satisfies SettingsTab

/** 领域闭集（= tab 值清单），供设置分区注册表校验声明领域。 */
export const SettingsDomainOrder = SettingsTabRouteDefinitions.map(
  (definition) => definition.value
) as readonly SettingsTab[]

/**
 * 允许零注册分区的领域。
 *
 * 只有扩展区——它是「装了 mod 才出现」的容器。其余领域为空即 builtin 分区漏注册，
 * 注册表会当场抛错而不是渲染一个空白 tab。
 */
export const SettingsDomainsAllowedEmpty = ['extensions'] as const satisfies readonly SettingsTab[]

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

export function isSettingsTab(value: LooseOptional<string>): value is SettingsTab {
  return (
    isString(value) &&
    SettingsTabRouteDefinitions.some((definition) => definition.value === value)
  )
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
