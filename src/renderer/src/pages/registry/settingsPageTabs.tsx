import type { ReactElement, RefObject } from 'react'

import { SettingsSection } from '@velaros/ui-velar/layout/Settings'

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

export interface SettingsTabRenderContext {
  providerCardRef: ProviderCardRef
  t: SettingsTranslate
}

interface SettingsTabDefinitionBase {
  value: SettingsTab
  labelKey: MessageKey
  debugOnly?: boolean
  render: (context: SettingsTabRenderContext) => ReactElement
}

const SettingsTabRenderers = {
  system: () => <SystemSettingsSection />,
  permissions: () => <PermissionsSettingsSection />,
  model: ({ providerCardRef }) => (
    <ModelSettingsSection providerCardRef={providerCardRef as ModelSettingsProviderCardRef} />
  ),
  skills: () => <SkillSettingsPanel />,
  tools: ({ t }) => (
    <SettingsSection title={t('settings.tabTools')}>
      <ToolSettingsPanel />
    </SettingsSection>
  ),
} satisfies Record<SettingsTab, (context: SettingsTabRenderContext) => ReactElement>

export const SettingsTabDefinitions = SettingsTabRouteDefinitions.map((definition) => ({
  ...definition,
  render: SettingsTabRenderers[definition.value],
})) satisfies readonly SettingsTabDefinitionBase[]

export type SettingsTabDefinition = (typeof SettingsTabDefinitions)[number]

export interface SettingsFocusTargets {
  providerCardRef: ProviderCardRef
}

export function getVisibleSettingsTabDefinitions(
  debugFeaturesEnabled: boolean
): readonly SettingsTabDefinition[] {
  return SettingsTabDefinitions.filter((definition) => {
    const debugOnly = (definition as { debugOnly?: boolean }).debugOnly
    return !debugOnly || debugFeaturesEnabled
  })
}

export function isSettingsTab(value: LooseOptional<string>): value is SettingsTab {
  return (
    isString(value) &&
    SettingsTabDefinitions.some((definition) => definition.value === value)
  )
}

export function isSettingsTabVisible(value: SettingsTab, debugFeaturesEnabled: boolean): boolean {
  return getVisibleSettingsTabDefinitions(debugFeaturesEnabled).some(
    (definition) => definition.value === value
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

export function getSettingsFocusElement(
  focus: SettingsFocusTarget,
  targets: SettingsFocusTargets
): LooseOptional<HTMLElement> {
  if (focus === 'provider') {
    return targets.providerCardRef.current
  }

  return null
}
