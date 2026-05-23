import type { Result } from '@shared/result'
import type {
  AgentExperienceMode,
  AgentProviderRuntimeConfig,
  AppLocale,
  AutoVerificationMode,
  MemoryEmbeddingConfig,
  OpenRouterRoutingConfig,
  SystemDefaultEditorId,
  SystemGitConfig,
  SystemMemoryConfig,
  SystemProjectDiscoveryConfig,
  SystemSkillsConfig,
  TeamModelMatrix,
  TeamWorkerModelConfig,
  TeamWorkerType,
  ThinkingDepth,
} from '@shared/types'

export interface RendererPreferencesContextValue {
  locale: AppLocale
  debugFeaturesEnabled: boolean
  showTranslationKeys: boolean
  setLocale: (locale: AppLocale) => Promise<void>
  setDebugFeaturesEnabled: (enabled: boolean) => Promise<void>
  setShowTranslationKeys: (enabled: boolean) => Promise<void>
}

export interface SystemConfigExecutionContextValue {
  agentExperienceMode: AgentExperienceMode
  thinkingDepth: ThinkingDepth
  autoVerificationMode: AutoVerificationMode
  defaultEditor: SystemDefaultEditorId
  maxSteps: number
  setAgentExperienceMode: (mode: AgentExperienceMode) => Promise<Result<void>>
  setThinkingDepth: (strategy: ThinkingDepth) => Promise<Result<void>>
  setAutoVerificationMode: (mode: AutoVerificationMode) => Promise<Result<void>>
  setDefaultEditor: (editor: SystemDefaultEditorId) => Promise<Result<void>>
  setMaxSteps: (maxSteps: number) => Promise<Result<void>>
}

export interface SystemConfigTeamModelContextValue {
  teamMaxSteps: number
  teamWorkerMaxSteps: number
  teamModelMatrix: TeamModelMatrix
  setTeamStepConfig: (patch: {
    teamMaxSteps?: number
    teamWorkerMaxSteps?: number
  }) => Promise<Result<void>>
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

export interface SystemConfigModelProviderContextValue {
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  openRouter: OpenRouterRoutingConfig
  memoryEmbedding: MemoryEmbeddingConfig
  setOpenRouterConfig: (patch: Partial<OpenRouterRoutingConfig>) => Promise<Result<void>>
  setMemoryEmbeddingConfig: (patch: Partial<MemoryEmbeddingConfig>) => Promise<Result<void>>
  setProviderRuntimeConfig: (
    provider: AgentProviderRuntimeConfig['provider'],
    patch: Partial<AgentProviderRuntimeConfig>
  ) => Promise<Result<void>>
}

export interface SystemConfigMemoryContextValue {
  config: SystemMemoryConfig
  setConfig: (patch: Partial<SystemMemoryConfig>) => Promise<Result<void>>
}

export interface SystemConfigToolsContextValue {
  disabledToolNames: string[]
  isEnabled: (toolName: string) => boolean
  setEnabled: (toolName: string, enabled: boolean) => Promise<Result<void>>
}

export interface SystemConfigContextValue {
  execution: SystemConfigExecutionContextValue
  teamModel: SystemConfigTeamModelContextValue
  projectDiscovery: SystemConfigProjectDiscoveryContextValue
  git: SystemConfigGitContextValue
  skills: SystemConfigSkillsContextValue
  modelProvider: SystemConfigModelProviderContextValue
  memory: SystemConfigMemoryContextValue
  tools: SystemConfigToolsContextValue
}
