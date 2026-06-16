import { createDefaultProviderRuntimeConfigs } from '@velaros/core/constants/chat'
import { createDefaultTeamModelMatrix } from '@velaros/core/constants/team'
import { WorkspaceInternalEntryNameList } from '@velaros/core/constants/workspaceVisibility'
import type { ChatConfig, RendererPreferences, SystemConfig } from '@velaros/core/types'

export const DefaultSessionAutoMemoryEnabled = true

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
    githubToken: '',
    privateKeyPath: '',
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
  browser: {
    searchEngine: 'google',
  },
  advancedRuntime: {
    runProfileOverride: 'auto',
    autoMemoryEnabled: true,
    workspaceSandboxEnabled: true,
    permissionConfirmationMode: 'standard-open',
  },
}

export const DefaultRendererPreferences: RendererPreferences = {
  locale: 'zh-CN',
  debugFeaturesEnabled: false,
  showTranslationKeys: false,
  primaryColor: '#111111',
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
