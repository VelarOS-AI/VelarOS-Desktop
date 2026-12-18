import type {
  AuxiliaryModelConfigs,
  AuxiliaryModelConfig,
  AuxiliaryModelTaskId,
  DesktopBrowserConfig,
  SystemAdvancedRuntimeConfig,
  SystemMemoryConfig,
} from '@velaros/ipc'
import type { AppLocale } from '@velaros/ipc/protocol'

import type { AppError } from '@velaros-ai/velaros/core/error'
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

export interface AppConfigIssue {
  operation: 'load' | 'save'
  error: AppError
}

export interface AppConfigDomainStatus {
  isReady: boolean
  isLoading: boolean
  isSaving: boolean
  issue: Nullable<AppConfigIssue>
  refresh: () => Promise<Result<void>>
}

interface AppConfigModelProviderContextValue extends AppConfigDomainStatus {
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  openRouter: Nullable<OpenRouterRoutingConfig>
  auxiliaryModels: Nullable<AuxiliaryModelConfigs>
  setAuxiliaryModelConfig: (
    taskId: AuxiliaryModelTaskId,
    patch: Partial<AuxiliaryModelConfig>
  ) => Promise<Result<void>>
  setOpenRouterConfig: (patch: Partial<OpenRouterRoutingConfig>) => Promise<Result<void>>
  setProviderRuntimeConfig: (
    provider: AgentProviderRuntimeConfig['provider'],
    patch: Partial<AgentProviderRuntimeConfig>
  ) => Promise<Result<void>>
}

interface AppConfigAdvancedRuntimeContextValue extends AppConfigDomainStatus {
  config: Nullable<SystemAdvancedRuntimeConfig>
  setConfig: (patch: AdvancedRuntimeConfigPatch) => Promise<Result<void>>
}

export type AdvancedRuntimeConfigPatch =
  | Partial<SystemAdvancedRuntimeConfig>
  | ((current: SystemAdvancedRuntimeConfig) => Partial<SystemAdvancedRuntimeConfig>)

export type SystemMemoryConfigPatch = Partial<SystemMemoryConfig>

interface AppConfigMemoryContextValue extends AppConfigDomainStatus {
  config: Nullable<SystemMemoryConfig>
  setConfig: (patch: SystemMemoryConfigPatch) => Promise<Result<void>>
}

interface AppConfigBrowserContextValue extends AppConfigDomainStatus {
  config: Nullable<DesktopBrowserConfig>
  setConfig: (patch: Partial<DesktopBrowserConfig>) => Promise<Result<void>>
}

export interface AppConfigContextValue {
  modelProvider: AppConfigModelProviderContextValue
  browser: AppConfigBrowserContextValue
  memory: AppConfigMemoryContextValue
  advancedRuntime: AppConfigAdvancedRuntimeContextValue
}
