import type { ReactElement, RefObject } from 'react'

import { SettingsSection } from '@velaros/ui-velar'

import {
  ModelSettingsSection,
  PermissionsSettingsSection,
  SkillSettingsPanel,
  SystemSettingsSection,
  ToolSettingsPanel,
} from '@components/settings'
import type { MessageKey, TranslateParams } from '@/i18n'

type SettingsTranslate = (key: MessageKey, params?: TranslateParams) => string
type ProviderCardRef = RefObject<LooseOptional<HTMLDivElement>>
type ModelSettingsProviderCardRef = Parameters<typeof ModelSettingsSection>[0]['providerCardRef']

export interface SettingsTabRenderContext {
  providerCardRef: ProviderCardRef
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
    render: ({ providerCardRef }) => (
      <ModelSettingsSection providerCardRef={providerCardRef as ModelSettingsProviderCardRef} />
    ),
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
  getElement: (targets: SettingsFocusTargets) => LooseOptional<HTMLElement>
}

export interface SettingsFocusTargets {
  providerCardRef: ProviderCardRef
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
  return SettingsTabDefinitions.filter((definition) => {
    const debugOnly = (definition as { debugOnly?: boolean }).debugOnly
    return !debugOnly || debugFeaturesEnabled
  })
}

export function isSettingsTab(value: LooseOptional<string>): value is SettingsTab {
  return isString(value) && SettingsTabDefinitions.some((definition) => definition.value === value)
}

export function isSettingsTabVisible(value: SettingsTab, debugFeaturesEnabled: boolean): boolean {
  return getVisibleSettingsTabDefinitions(debugFeaturesEnabled).some(
    (definition) => definition.value === value
  )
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

export function getSettingsFocusElement(
  focus: SettingsFocusTarget,
  targets: SettingsFocusTargets
): LooseOptional<HTMLElement> {
  return SettingsFocusTargetDefinitions.find(
    (definition) => definition.value === focus
  )?.getElement(targets)
}
