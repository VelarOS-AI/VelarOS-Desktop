import type {
  AuxiliaryModelConfigs,
  AuxiliaryModelTaskId,
  DesktopBrowserConfig,
  SystemAdvancedRuntimeConfig,
  SystemMemoryConfig,
} from '@velaros/ipc'
import type { AppLocale } from '@velaros/ipc/protocol'

import type { Result } from '@velaros-ai/velaros/core/result'
import type {
  AgentProviderRuntimeConfig,
  OpenRouterRoutingConfig,
} from '@velaros-ai/velaros/model/contracts'

export interface RendererPreferencesContextValue {
  locale: AppLocale
  debugFeaturesEnabled: boolean
  showTranslationKeys: boolean
  primaryColor: string
  setLocale: (locale: AppLocale) => Promise<void>
  setDebugFeaturesEnabled: (enabled: boolean) => Promise<void>
  setShowTranslationKeys: (enabled: boolean) => Promise<void>
  setPrimaryColor: (color: string) => Promise<void>
}

interface AppConfigModelProviderContextValue {
  isReady: boolean
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  openRouter: OpenRouterRoutingConfig
  auxiliaryModels: AuxiliaryModelConfigs
  setAuxiliaryModelEnabled: (
    taskId: AuxiliaryModelTaskId,
    enabled: boolean
  ) => Promise<Result<void>>
  setOpenRouterConfig: (patch: Partial<OpenRouterRoutingConfig>) => Promise<Result<void>>
  setProviderRuntimeConfig: (
    provider: AgentProviderRuntimeConfig['provider'],
    patch: Partial<AgentProviderRuntimeConfig>
  ) => Promise<Result<void>>
}

interface AppConfigAdvancedRuntimeContextValue {
  config: SystemAdvancedRuntimeConfig
  setConfig: (patch: Partial<SystemAdvancedRuntimeConfig>) => Promise<Result<void>>
}

export type SystemMemoryConfigPatch = Partial<SystemMemoryConfig>

interface AppConfigMemoryContextValue {
  config: SystemMemoryConfig
  setConfig: (patch: SystemMemoryConfigPatch) => Promise<Result<void>>
}

interface AppConfigBrowserContextValue {
  config: DesktopBrowserConfig
  setConfig: (patch: Partial<DesktopBrowserConfig>) => Promise<Result<void>>
}

export interface AppConfigContextValue {
  modelProvider: AppConfigModelProviderContextValue
  browser: AppConfigBrowserContextValue
  memory: AppConfigMemoryContextValue
  advancedRuntime: AppConfigAdvancedRuntimeContextValue
}
