import { createDefaultProviderRuntimeConfigs } from '@shared/constants/chat'
import { MaxExecutionStepCount } from '@shared/constants/steps'
import { createDefaultTeamModelMatrix } from '@shared/constants/team'
import { WorkspaceInternalEntryNameList } from '@shared/constants/workspaceVisibility'
import type { ChatConfig, RendererPreferences, SystemConfig } from '@shared/types'

export const DefaultSystemConfig: SystemConfig = {
  agentExperienceMode: 'team',
  teamStrategy: 'balanced',
  autoVerificationMode: 'quick',
  defaultEditor: 'system',
  maxSteps: MaxExecutionStepCount,
  teamModelMatrix: createDefaultTeamModelMatrix(),
  disabledToolNames: [],
  permissions: {
    allowFullAccess: false,
    allowShellEnvironmentRefresh: true,
    allowBackgroundCommandStart: true,
  },
  projectDiscovery: {
    scanRoots: [],
    maxDepth: 5,
    excludeNames: [...WorkspaceInternalEntryNameList],
  },
  skills: {
    entries: [],
  },
  prompt: {
    segmentOverrides: [],
  },
  providerRuntimeConfigs: createDefaultProviderRuntimeConfigs(),
  openRouter: {
    useFreeModelsForDebug: false,
  },
  memoryEmbedding: {
    provider: 'auto',
    model: '',
  },
  memory: {
    autoMemoryEnabled: true,
  },
}

export const DefaultRendererPreferences: RendererPreferences = {
  locale: 'zh-CN',
  debugFeaturesEnabled: false,
  showTranslationKeys: false,
}

export interface AppConfigMap {
  chat: ChatConfig
  system: SystemConfig
}

export const ConfigKey = {
  CHAT: 'chat',
  SYSTEM: 'system',
} as const

export type ConfigKeyValue = keyof AppConfigMap
