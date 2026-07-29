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
