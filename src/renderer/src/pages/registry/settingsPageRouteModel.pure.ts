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
    value: 'skills',
    labelKey: 'settings.tabSkills',
  },
  {
    value: 'tools',
    labelKey: 'settings.tabTools',
    debugOnly: true,
  },
] as const satisfies readonly SettingsTabRouteDefinitionBase[]

export type SettingsTab = (typeof SettingsTabRouteDefinitions)[number]['value']

export const DefaultSettingsTab = 'system' satisfies SettingsTab

interface SettingsFocusTargetRouteDefinitionBase {
  value: string
  tab: SettingsTab
}

export const SettingsFocusTargetRouteDefinitions = [
  {
    value: 'provider',
    tab: 'model',
  },
] as const satisfies readonly SettingsFocusTargetRouteDefinitionBase[]

export type SettingsFocusTarget = (typeof SettingsFocusTargetRouteDefinitions)[number]['value']

export function getVisibleSettingsTabRouteDefinitions(
  debugFeaturesEnabled: boolean
): readonly (typeof SettingsTabRouteDefinitions)[number][] {
  return SettingsTabRouteDefinitions.filter((definition) => {
    const debugOnly = (definition as { debugOnly?: boolean }).debugOnly
    return !debugOnly || debugFeaturesEnabled
  })
}

export function isSettingsTab(value: LooseOptional<string>): value is SettingsTab {
  return (
    isString(value) &&
    SettingsTabRouteDefinitions.some((definition) => definition.value === value)
  )
}

export function isSettingsTabVisible(value: SettingsTab, debugFeaturesEnabled: boolean): boolean {
  return getVisibleSettingsTabRouteDefinitions(debugFeaturesEnabled).some(
    (definition) => definition.value === value
  )
}

export function isSettingsFocusTarget(
  value: LooseOptional<string>
): value is SettingsFocusTarget {
  return (
    isString(value) &&
    SettingsFocusTargetRouteDefinitions.some((definition) => definition.value === value)
  )
}

export function getSettingsTabForFocusTarget(focus: SettingsFocusTarget): SettingsTab {
  return (
    SettingsFocusTargetRouteDefinitions.find((definition) => definition.value === focus)?.tab ??
    DefaultSettingsTab
  )
}
