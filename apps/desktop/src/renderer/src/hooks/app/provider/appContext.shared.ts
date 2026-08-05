import type { AppLocale, ThinkingDepth } from '@velaros-ai/agent/protocol'
import type { Result } from '@velaros-ai/core/result'
import type {
  AgentProviderRuntimeConfig,
  OpenRouterRoutingConfig,
} from '@velaros-ai/model/contracts'
import type { SystemDefaultEditorId } from '@velaros-ai/system/contracts'

import type {
  AuxiliaryModelConfig,
  AuxiliaryModelConfigs,
  AuxiliaryModelTaskId,
  ContextSummarizerConfig,
  DesktopBrowserConfig,
  DesktopProjectDiscoveryConfig,
  DesktopProjectGitConfig,
  KnowledgeEmbeddingConfig,
  SystemAdvancedRuntimeConfig,
  SystemMemoryCaptureConfig,
  SystemMemoryConfig,
  SystemProactiveCompanionConfig,
  ToggleableAuxiliaryModelTaskId,
} from '@velaros/ipc'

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

interface AppConfigExecutionContextValue {
  defaultRunStrategy: ThinkingDepth
  defaultEditor: SystemDefaultEditorId
  setDefaultRunStrategy: (strategy: ThinkingDepth) => Promise<Result<void>>
  setDefaultEditor: (editor: SystemDefaultEditorId) => Promise<Result<void>>
}

interface AppConfigProjectDiscoveryContextValue {
  config: DesktopProjectDiscoveryConfig
  setConfig: (patch: Partial<DesktopProjectDiscoveryConfig>) => Promise<Result<void>>
}

interface AppConfigGitContextValue {
  config: DesktopProjectGitConfig
  setConfig: (patch: Partial<DesktopProjectGitConfig>) => Promise<Result<void>>
}

interface AppConfigModelProviderContextValue {
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  openRouter: OpenRouterRoutingConfig
  knowledgeEmbedding: KnowledgeEmbeddingConfig
  contextSummarizer: ContextSummarizerConfig
  auxiliaryModels: AuxiliaryModelConfigs
  setOpenRouterConfig: (patch: Partial<OpenRouterRoutingConfig>) => Promise<Result<void>>
  setKnowledgeEmbeddingConfig: (patch: Partial<KnowledgeEmbeddingConfig>) => Promise<Result<void>>
  setContextSummarizerConfig: (patch: Partial<ContextSummarizerConfig>) => Promise<Result<void>>
  setAuxiliaryModelConfig: (
    taskId: AuxiliaryModelTaskId,
    patch: Partial<AuxiliaryModelConfig>
  ) => Promise<Result<void>>
  /** 辅助任务开关：只有 `ToggleableAuxiliaryModelTaskIds` 里的任务有这条轴。 */
  setAuxiliaryModelEnabled: (
    taskId: ToggleableAuxiliaryModelTaskId,
    enabled: boolean
  ) => Promise<Result<void>>
  setProviderRuntimeConfig: (
    provider: AgentProviderRuntimeConfig['provider'],
    patch: Partial<AgentProviderRuntimeConfig>
  ) => Promise<Result<void>>
}

interface AppConfigToolsContextValue {
  disabledToolNames: string[]
  isEnabled: (toolName: string) => boolean
  setEnabled: (toolName: string, enabled: boolean) => Promise<Result<void>>
}

interface AppConfigAdvancedRuntimeContextValue {
  config: SystemAdvancedRuntimeConfig
  setConfig: (patch: Partial<SystemAdvancedRuntimeConfig>) => Promise<Result<void>>
}

export type SystemMemoryConfigPatch = Omit<Partial<SystemMemoryConfig>, 'capture'> & {
  capture?: Partial<SystemMemoryCaptureConfig>
}

interface AppConfigMemoryContextValue {
  config: SystemMemoryConfig
  setConfig: (patch: SystemMemoryConfigPatch) => Promise<Result<void>>
}

interface AppConfigProactiveCompanionContextValue {
  config: SystemProactiveCompanionConfig
  setConfig: (patch: Partial<SystemProactiveCompanionConfig>) => Promise<Result<void>>
}

interface AppConfigBrowserContextValue {
  config: DesktopBrowserConfig
  setConfig: (patch: Partial<DesktopBrowserConfig>) => Promise<Result<void>>
}

export interface AppConfigContextValue {
  execution: AppConfigExecutionContextValue
  projectDiscovery: AppConfigProjectDiscoveryContextValue
  git: AppConfigGitContextValue
  modelProvider: AppConfigModelProviderContextValue
  tools: AppConfigToolsContextValue
  browser: AppConfigBrowserContextValue
  memory: AppConfigMemoryContextValue
  proactiveCompanion: AppConfigProactiveCompanionContextValue
  advancedRuntime: AppConfigAdvancedRuntimeContextValue
}
