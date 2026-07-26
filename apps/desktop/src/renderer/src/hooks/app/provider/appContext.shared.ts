import type { Result } from '@velaros-ai/core/result'
import type { AppLocale, ThinkingDepth } from '@velaros-ai/core/types'
import type { AgentProviderRuntimeConfig, OpenRouterRoutingConfig } from '@velaros-ai/model-runtime/contracts'
import type { SystemDefaultEditorId } from '@velaros-ai/system-tools/contracts'

import type { AuxiliaryModelConfig, AuxiliaryModelConfigs, AuxiliaryModelTaskId, ContextSummarizerConfig, KnowledgeEmbeddingConfig, SystemAdvancedRuntimeConfig, SystemBrowserConfig, SystemGitConfig, SystemMemoryCaptureConfig, SystemMemoryConfig, SystemProactiveCompanionConfig, SystemProjectDiscoveryConfig, TeamModelMatrix, TeamWorkerModelConfig, TeamWorkerType } from '@velaros/ipc'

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

export interface SystemConfigExecutionContextValue {
  defaultRunStrategy: ThinkingDepth
  defaultEditor: SystemDefaultEditorId
  setDefaultRunStrategy: (strategy: ThinkingDepth) => Promise<Result<void>>
  setDefaultEditor: (editor: SystemDefaultEditorId) => Promise<Result<void>>
}

export interface SystemConfigTeamModelContextValue {
  teamModelMatrix: TeamModelMatrix
  setTeamModelMatrix: (teamModelMatrix: TeamModelMatrix) => Promise<Result<void>>
  setTeamWorkerModelConfig: (
    strategy: ThinkingDepth,
    workerType: TeamWorkerType,
    patch: Partial<TeamWorkerModelConfig>
  ) => Promise<Result<void>>
}

export interface SystemConfigProjectDiscoveryContextValue {
  config: SystemProjectDiscoveryConfig
  setConfig: (patch: Partial<SystemProjectDiscoveryConfig>) => Promise<Result<void>>
}

export interface SystemConfigGitContextValue {
  config: SystemGitConfig
  setConfig: (patch: Partial<SystemGitConfig>) => Promise<Result<void>>
}

export interface SystemConfigThinkingContextValue {
  autoTranslateThinking: boolean
  setAutoTranslateThinking: (enabled: boolean) => Promise<Result<void>>
}

export interface SystemConfigModelProviderContextValue {
  thinking: SystemConfigThinkingContextValue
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
  setProviderRuntimeConfig: (
    provider: AgentProviderRuntimeConfig['provider'],
    patch: Partial<AgentProviderRuntimeConfig>
  ) => Promise<Result<void>>
}

export interface SystemConfigToolsContextValue {
  disabledToolNames: string[]
  isEnabled: (toolName: string) => boolean
  setEnabled: (toolName: string, enabled: boolean) => Promise<Result<void>>
}

export interface SystemConfigAdvancedRuntimeContextValue {
  config: SystemAdvancedRuntimeConfig
  setConfig: (patch: Partial<SystemAdvancedRuntimeConfig>) => Promise<Result<void>>
}

export type SystemMemoryConfigPatch = Omit<Partial<SystemMemoryConfig>, 'capture'> & {
  capture?: Partial<SystemMemoryCaptureConfig>
}

export interface SystemConfigMemoryContextValue {
  config: SystemMemoryConfig
  setConfig: (patch: SystemMemoryConfigPatch) => Promise<Result<void>>
}

export interface SystemConfigProactiveCompanionContextValue {
  config: SystemProactiveCompanionConfig
  setConfig: (patch: Partial<SystemProactiveCompanionConfig>) => Promise<Result<void>>
}

export interface SystemConfigBrowserContextValue {
  config: SystemBrowserConfig
  setConfig: (patch: Partial<SystemBrowserConfig>) => Promise<Result<void>>
}

export interface SystemConfigContextValue {
  execution: SystemConfigExecutionContextValue
  teamModel: SystemConfigTeamModelContextValue
  projectDiscovery: SystemConfigProjectDiscoveryContextValue
  git: SystemConfigGitContextValue
  modelProvider: SystemConfigModelProviderContextValue
  tools: SystemConfigToolsContextValue
  browser: SystemConfigBrowserContextValue
  memory: SystemConfigMemoryContextValue
  proactiveCompanion: SystemConfigProactiveCompanionContextValue
  advancedRuntime: SystemConfigAdvancedRuntimeContextValue
}
