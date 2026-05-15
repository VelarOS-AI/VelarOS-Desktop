import type { ReactElement, RefObject } from 'react'

import { SettingsSection } from '@velaros/ui-velar'

import {
  ModelSettingsSection,
  PermissionsSettingsSection,
  SkillSettingsPanel,
  SystemSettingsSection,
  ToolSettingsPanel,
} from '@components/settings'
import type { TranslateParams } from '@/i18n/core/i18n.shared'
import type { MessageKey } from '@/i18n/messages'

type SettingsTranslate = (key: MessageKey, params?: TranslateParams) => string

export interface SettingsTabRenderContext {
  providerCardRef: RefObject<HTMLDivElement | null>
  t: SettingsTranslate
}

interface SettingsTabDefinitionBase {
  value: string
  labelKey: MessageKey
  debugOnly?: boolean
  render: (context: SettingsTabRenderContext) => ReactElement
}

export const SettingsTabDefinitions = [
  {
    value: 'system',
    labelKey: 'settings.tabSystem',
    render: () => <SystemSettingsSection />,
  },
  {
    value: 'permissions',
    labelKey: 'settings.tabPermissions',
    render: () => <PermissionsSettingsSection />,
  },
  {
    value: 'model',
    labelKey: 'settings.tabModel',
    render: ({ providerCardRef }) => <ModelSettingsSection providerCardRef={providerCardRef} />,
  },
  {
    value: 'skills',
    labelKey: 'settings.tabSkills',
    render: () => <SkillSettingsPanel />,
  },
  {
    value: 'tools',
    labelKey: 'settings.tabTools',
    debugOnly: true,
    render: ({ t }) => (
      <SettingsSection title={t('settings.tabTools')}>
        <ToolSettingsPanel />
      </SettingsSection>
    ),
  },
] as const satisfies readonly SettingsTabDefinitionBase[]

export type SettingsTabDefinition = (typeof SettingsTabDefinitions)[number]
export type SettingsTab = SettingsTabDefinition['value']

export const DefaultSettingsTab = 'system' satisfies SettingsTab

interface SettingsFocusTargetDefinitionBase {
  value: string
  tab: SettingsTab
  getElement: (targets: SettingsFocusTargets) => HTMLElement | null
}

export interface SettingsFocusTargets {
  providerCardRef: RefObject<HTMLDivElement | null>
}

export const SettingsFocusTargetDefinitions = [
  {
    value: 'provider',
    tab: 'model',
    getElement: ({ providerCardRef }) => providerCardRef.current,
  },
] as const satisfies readonly SettingsFocusTargetDefinitionBase[]

export type SettingsFocusTarget = (typeof SettingsFocusTargetDefinitions)[number]['value']

export function getVisibleSettingsTabDefinitions(
  debugFeaturesEnabled: boolean
): readonly SettingsTabDefinition[] {
  return SettingsTabDefinitions.filter(
    (definition) => !('debugOnly' in definition) || !definition.debugOnly || debugFeaturesEnabled
  )
}

export function isSettingsTab(value: string | null): value is SettingsTab {
  return (
    typeof value === 'string' &&
    SettingsTabDefinitions.some((definition) => definition.value === value)
  )
}

export function isSettingsTabVisible(value: SettingsTab, debugFeaturesEnabled: boolean): boolean {
  return getVisibleSettingsTabDefinitions(debugFeaturesEnabled).some(
    (definition) => definition.value === value
  )
}

export function isSettingsFocusTarget(value: string | null): value is SettingsFocusTarget {
  return (
    typeof value === 'string' &&
    SettingsFocusTargetDefinitions.some((definition) => definition.value === value)
  )
}

export function getSettingsTabForFocusTarget(focus: SettingsFocusTarget): SettingsTab {
  return (
    SettingsFocusTargetDefinitions.find((definition) => definition.value === focus)?.tab ??
    DefaultSettingsTab
  )
}

export function getSettingsFocusElement(
  focus: SettingsFocusTarget,
  targets: SettingsFocusTargets
): HTMLElement | null {
  return (
    SettingsFocusTargetDefinitions.find((definition) => definition.value === focus)?.getElement(
      targets
    ) ?? null
  )
}
