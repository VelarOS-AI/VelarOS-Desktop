import type { Result } from '@shared/result'
import type {
  AgentExperienceMode,
  AgentProviderRuntimeConfig,
  AppLocale,
  AutoVerificationMode,
  MemoryEmbeddingConfig,
  OpenRouterRoutingConfig,
  SystemDefaultEditorId,
  SystemMemoryConfig,
  SystemPermissionConfig,
  SystemProjectDiscoveryConfig,
  SystemSkillsConfig,
  TeamModelMatrix,
  TeamStrategy,
  TeamWorkerModelConfig,
  TeamWorkerType,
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
  teamStrategy: TeamStrategy
  autoVerificationMode: AutoVerificationMode
  defaultEditor: SystemDefaultEditorId
  maxSteps: number
  setAgentExperienceMode: (mode: AgentExperienceMode) => Promise<Result<void>>
  setTeamStrategy: (strategy: TeamStrategy) => Promise<Result<void>>
  setAutoVerificationMode: (mode: AutoVerificationMode) => Promise<Result<void>>
  setDefaultEditor: (editor: SystemDefaultEditorId) => Promise<Result<void>>
  setMaxSteps: (maxSteps: number) => Promise<Result<void>>
}

export interface SystemConfigTeamModelContextValue {
  teamModelMatrix: TeamModelMatrix
  setTeamModelMatrix: (teamModelMatrix: TeamModelMatrix) => Promise<Result<void>>
  setTeamWorkerModelConfig: (
    strategy: TeamStrategy,
    workerType: TeamWorkerType,
    patch: Partial<TeamWorkerModelConfig>
  ) => Promise<Result<void>>
}

export interface SystemConfigPermissionContextValue {
  permissions: SystemPermissionConfig
  setPermission: <K extends keyof SystemPermissionConfig>(
    key: K,
    enabled: SystemPermissionConfig[K]
  ) => Promise<Result<void>>
}

export interface SystemConfigProjectDiscoveryContextValue {
  config: SystemProjectDiscoveryConfig
  setConfig: (patch: Partial<SystemProjectDiscoveryConfig>) => Promise<Result<void>>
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
  permission: SystemConfigPermissionContextValue
  projectDiscovery: SystemConfigProjectDiscoveryContextValue
  skills: SystemConfigSkillsContextValue
  modelProvider: SystemConfigModelProviderContextValue
  memory: SystemConfigMemoryContextValue
  tools: SystemConfigToolsContextValue
}
