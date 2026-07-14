import type { ReactElement, RefObject } from 'react'

import { SettingsSection } from '@velaros/ui/product/layout/Settings'

import {
  AppResourcePluginMarketplacePanel,
  CliConnectorMarketplacePanel,
  CustomAgentSettingsPanel,
  MemorySettingsSection,
  ModelSettingsSection,
  PermissionsSettingsSection,
  SkillSettingsPanel,
  SystemSettingsSection,
  ToolSettingsPanel,
} from '@components/settings'
import type { MessageKey, TranslateParams } from '@/i18n'
import type { CloudFeatureAccessSnapshot } from '@/runtime/account/cloudAccountModel'

import {
  type SettingsFocusTarget,
  SettingsFocusTargetDefinitions,
  type SettingsTab,
  SettingsTabRouteDefinitions,
} from './settingsRouteContract'

type SettingsTranslate = (key: MessageKey, params?: TranslateParams) => string
type ProviderCardRef = RefObject<LooseOptional<HTMLDivElement>>
type ModelSettingsProviderCardRef = Parameters<typeof ModelSettingsSection>[0]['providerCardRef']

export {
  DefaultSettingsTab,
  getSettingsTabForFocusTarget,
  type SettingsFocusTarget,
  SettingsFocusTargetDefinitions,
  type SettingsTab,
  SettingsTabRouteDefinitions,
} from './settingsRouteContract'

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
  memory: () => <MemorySettingsSection />,
  skills: () => <SkillSettingsPanel />,
  agents: () => <CustomAgentSettingsPanel />,
  plugins: () => <AppResourcePluginMarketplacePanel />,
  connectors: () => <CliConnectorMarketplacePanel />,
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
  debugFeaturesEnabled: boolean,
  featureAccess: CloudFeatureAccessSnapshot,
  hasInstalledAppResourcePlugins: boolean
): readonly SettingsTabDefinition[] {
  return SettingsTabDefinitions.filter((definition) => {
    const debugOnly = (definition as { debugOnly?: boolean }).debugOnly
    if (debugOnly && !debugFeaturesEnabled) return false
    return (
      definition.value !== 'plugins' ||
      (featureAccess.pluginMarketplace && hasInstalledAppResourcePlugins)
    )
  })
}

export function isSettingsTab(value: LooseOptional<string>): value is SettingsTab {
  return (
    isString(value) && SettingsTabRouteDefinitions.some((definition) => definition.value === value)
  )
}

export function isSettingsTabVisible(
  value: SettingsTab,
  debugFeaturesEnabled: boolean,
  featureAccess: CloudFeatureAccessSnapshot,
  hasInstalledAppResourcePlugins: boolean
): boolean {
  return getVisibleSettingsTabDefinitions(
    debugFeaturesEnabled,
    featureAccess,
    hasInstalledAppResourcePlugins
  ).some((definition) => definition.value === value)
}

export function isSettingsFocusTarget(value: LooseOptional<string>): value is SettingsFocusTarget {
  return (
    isString(value) &&
    SettingsFocusTargetDefinitions.some((definition) => definition.value === value)
  )
}

export function getSettingsFocusElement(
  focus: SettingsFocusTarget,
  targets: SettingsFocusTargets
): LooseOptional<HTMLElement> {
  if (focus === 'provider') return targets.providerCardRef.current

  return null
}
