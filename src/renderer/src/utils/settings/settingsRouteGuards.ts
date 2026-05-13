import type { SettingsFocusTarget, SettingsTab } from '@/pages/SettingsPage'

export function isSettingsTab(value: string | null): value is SettingsTab {
  return (
    value === 'system' ||
    value === 'permissions' ||
    value === 'model' ||
    value === 'memory' ||
    value === 'tools'
  )
}

export function isSettingsFocusTarget(value: string | null): value is SettingsFocusTarget {
  return value === 'provider'
}
