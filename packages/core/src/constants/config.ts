import { createDefaultProviderRuntimeConfigs } from '@velaros/core/constants/chat'
import {
  DefaultTeamMaxStepCount,
  DefaultTeamWorkerStepCount,
  MaxExecutionStepCount,
} from '@velaros/core/constants/steps'
import { createDefaultTeamModelMatrix } from '@velaros/core/constants/team'
import { WorkspaceInternalEntryNameList } from '@velaros/core/constants/workspaceVisibility'
import type {
  ChatConfig,
  RendererPreferences,
  SessionPermissionApprovalMode,
  SystemConfig,
} from '@velaros/core/types'

export const DefaultSessionPermissionApprovalMode: SessionPermissionApprovalMode = 'low-risk'

export const DefaultSystemConfig: SystemConfig = {
  agentExperienceMode: 'solo',
  thinkingDepth: 'balanced',
  autoVerificationMode: 'quick',
  defaultEditor: 'velaros-light',
  maxSteps: MaxExecutionStepCount,
  teamMaxSteps: DefaultTeamMaxStepCount,
  teamWorkerMaxSteps: DefaultTeamWorkerStepCount,
  teamModelMatrix: createDefaultTeamModelMatrix(),
  disabledToolNames: [],
  projectDiscovery: {
    scanRoots: [],
    maxDepth: 5,
    excludeNames: [...WorkspaceInternalEntryNameList],
  },
  git: {
    sshKeyPath: '',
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
