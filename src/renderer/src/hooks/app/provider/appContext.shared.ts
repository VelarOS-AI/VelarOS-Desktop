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

export interface SystemConfigContextValue {
  agentExperienceMode: AgentExperienceMode
  teamStrategy: TeamStrategy
  autoVerificationMode: AutoVerificationMode
  defaultEditor: SystemDefaultEditorId
  maxSteps: number
  teamModelMatrix: TeamModelMatrix
  permissions: SystemPermissionConfig
  projectDiscovery: SystemProjectDiscoveryConfig
  skills: SystemSkillsConfig
  openRouter: OpenRouterRoutingConfig
  memoryEmbedding: MemoryEmbeddingConfig
  memory: SystemMemoryConfig
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  disabledToolNames: string[]
  setAgentExperienceMode: (mode: AgentExperienceMode) => Promise<Result<void>>
  setTeamStrategy: (strategy: TeamStrategy) => Promise<Result<void>>
  setAutoVerificationMode: (mode: AutoVerificationMode) => Promise<Result<void>>
  setDefaultEditor: (editor: SystemDefaultEditorId) => Promise<Result<void>>
  setMaxSteps: (maxSteps: number) => Promise<Result<void>>
  setProjectDiscoveryConfig: (patch: Partial<SystemProjectDiscoveryConfig>) => Promise<Result<void>>
  setSkillsConfig: (skills: SystemSkillsConfig) => Promise<Result<void>>
  setOpenRouterConfig: (patch: Partial<OpenRouterRoutingConfig>) => Promise<Result<void>>
  setMemoryEmbeddingConfig: (patch: Partial<MemoryEmbeddingConfig>) => Promise<Result<void>>
  setMemoryConfig: (patch: Partial<SystemMemoryConfig>) => Promise<Result<void>>
  setTeamModelMatrix: (teamModelMatrix: TeamModelMatrix) => Promise<Result<void>>
  setTeamWorkerModelConfig: (
    strategy: TeamStrategy,
    workerType: TeamWorkerType,
    patch: Partial<TeamWorkerModelConfig>
  ) => Promise<Result<void>>
  setPermission: <K extends keyof SystemPermissionConfig>(
    key: K,
    enabled: SystemPermissionConfig[K]
  ) => Promise<Result<void>>
  setProviderRuntimeConfig: (
    provider: AgentProviderRuntimeConfig['provider'],
    patch: Partial<AgentProviderRuntimeConfig>
  ) => Promise<Result<void>>
  isToolEnabled: (toolName: string) => boolean
  setToolEnabled: (toolName: string, enabled: boolean) => Promise<Result<void>>
}
