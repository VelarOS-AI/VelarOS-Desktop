import type { Result } from '@velaros/core/result'
import type {
  AgentProviderRuntimeConfig,
  AppLocale,
  AutoVerificationMode,
  AuxiliaryModelConfig,
  AuxiliaryModelConfigs,
  AuxiliaryModelTaskId,
  ContextSummarizerConfig,
  MemoryEmbeddingConfig,
  OpenRouterRoutingConfig,
  ReasoningLanguagePreference,
  SystemAdvancedRuntimeConfig,
  SystemBrowserConfig,
  SystemDefaultEditorId,
  SystemGitConfig,
  SystemProjectDiscoveryConfig,
  SystemSafetyConfig,
  SystemSkillsConfig,
  TeamModelMatrix,
  TeamWorkerModelConfig,
  TeamWorkerType,
  ThinkingDepth,
} from '@velaros/core/types'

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
  autoVerificationMode: AutoVerificationMode
  defaultEditor: SystemDefaultEditorId
  setDefaultRunStrategy: (strategy: ThinkingDepth) => Promise<Result<void>>
  setAutoVerificationMode: (mode: AutoVerificationMode) => Promise<Result<void>>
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

export interface SystemConfigSkillsContextValue {
  config: SystemSkillsConfig
  setConfig: (skills: SystemSkillsConfig) => Promise<Result<void>>
}

export interface SystemConfigThinkingContextValue {
  autoTranslateThinking: boolean
  reasoningLanguage: ReasoningLanguagePreference
  setAutoTranslateThinking: (enabled: boolean) => Promise<Result<void>>
  setConfig: (
    patch: Partial<{
      autoTranslateThinking: boolean
      reasoningLanguage: ReasoningLanguagePreference
    }>
  ) => Promise<Result<void>>
}

export interface SystemConfigModelProviderContextValue {
  thinking: SystemConfigThinkingContextValue
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  openRouter: OpenRouterRoutingConfig
  memoryEmbedding: MemoryEmbeddingConfig
  contextSummarizer: ContextSummarizerConfig
  auxiliaryModels: AuxiliaryModelConfigs
  setOpenRouterConfig: (patch: Partial<OpenRouterRoutingConfig>) => Promise<Result<void>>
  setMemoryEmbeddingConfig: (patch: Partial<MemoryEmbeddingConfig>) => Promise<Result<void>>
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

export interface SystemConfigSafetyContextValue {
  config: SystemSafetyConfig
  setConfig: (patch: Partial<SystemSafetyConfig>) => Promise<Result<void>>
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
  skills: SystemConfigSkillsContextValue
  modelProvider: SystemConfigModelProviderContextValue
  tools: SystemConfigToolsContextValue
  browser: SystemConfigBrowserContextValue
  systemSafety: SystemConfigSafetyContextValue
  advancedRuntime: SystemConfigAdvancedRuntimeContextValue
}
