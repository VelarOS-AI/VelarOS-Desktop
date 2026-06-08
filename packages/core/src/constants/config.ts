import { createDefaultProviderRuntimeConfigs } from '@velaros/core/constants/chat'
import { createDefaultTeamModelMatrix } from '@velaros/core/constants/team'
import { WorkspaceInternalEntryNameList } from '@velaros/core/constants/workspaceVisibility'
import type {
  ChatConfig,
  RendererPreferences,
  SessionPermissionApprovalMode,
  SystemConfig,
} from '@velaros/core/types'

export const DefaultSessionPermissionApprovalMode: SessionPermissionApprovalMode = 'low-risk'
export const DefaultSessionAutoMemoryEnabled = true
export const DefaultSessionWebSearchEnabled = false

export const DefaultSystemConfig: SystemConfig = {
  thinkingDepth: 'balanced',
  autoVerificationMode: 'quick',
  defaultEditor: 'velaros-light',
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
  contextSummarizer: {
    provider: 'chat-config',
    model: '',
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
