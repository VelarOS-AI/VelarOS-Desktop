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

import {
  getVisibleSettingsTabRouteDefinitions,
  SettingsTabRouteDefinitions,
  type SettingsFocusTarget,
  type SettingsTab,
} from './settingsPageRouteModel.pure'

export {
  DefaultSettingsTab,
  getSettingsTabForFocusTarget,
  isSettingsFocusTarget,
  isSettingsTab,
  isSettingsTabVisible,
} from './settingsPageRouteModel.pure'
export type { SettingsFocusTarget, SettingsTab } from './settingsPageRouteModel.pure'

type SettingsTranslate = (key: MessageKey, params?: TranslateParams) => string
type ProviderCardRef = RefObject<LooseOptional<HTMLDivElement>>
type ModelSettingsProviderCardRef = Parameters<typeof ModelSettingsSection>[0]['providerCardRef']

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
  const visibleTabs = new Set(
    getVisibleSettingsTabRouteDefinitions(debugFeaturesEnabled).map(
      (definition) => definition.value
    )
  )

  return SettingsTabDefinitions.filter((definition) => visibleTabs.has(definition.value))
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
