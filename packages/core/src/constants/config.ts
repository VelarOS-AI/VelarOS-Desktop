import { createDefaultProviderRuntimeConfigs } from '@velaros/core/constants/chat'
import { createDefaultTeamModelMatrix } from '@velaros/core/constants/team'
import { WorkspaceInternalEntryNameList } from '@velaros/core/constants/workspaceVisibility'
import type { ChatConfig, RendererPreferences, SystemConfig } from '@velaros/core/types'

export const DefaultSessionAutoMemoryEnabled = true

function createDefaultAuxiliaryModelConfigs(): SystemConfig['auxiliaryModels'] {
  return {
    thinkingTranslation: {
      provider: 'chat-config',
      model: '',
    },
    gitCommitMessage: {
      provider: 'chat-config',
      model: '',
    },
    systemSafetyDiagnosis: {
      provider: 'chat-config',
      model: '',
    },
    memoryChatDraft: {
      provider: 'chat-config',
      model: '',
    },
    memoryCuration: {
      provider: 'chat-config',
      model: '',
    },
    memoryRelevance: {
      provider: 'chat-config',
      model: '',
    },
    subAgentGuidanceRelay: {
      provider: 'chat-config',
      model: '',
    },
  }
}

export const DefaultSystemConfig: SystemConfig = {
  thinkingDepth: 'balanced',
  reasoningLanguage: 'auto',
  autoTranslateThinking: false,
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
  auxiliaryModels: createDefaultAuxiliaryModelConfigs(),
  browser: {
    searchEngine: 'google',
    automationMode: 'webview',
  },
  systemSafety: {
    enabled: true,
    mode: 'protective',
    sampleIntervalMs: 30_000,
    cpuUsageWarnPercent: 80,
    cpuUsageCriticalPercent: 92,
    memoryUsageWarnPercent: 82,
    memoryUsageCriticalPercent: 94,
    swapUsageWarnPercent: 35,
    swapUsageCriticalPercent: 65,
    loadWarnPercent: 110,
    loadCriticalPercent: 140,
    velarosProcessMemoryWarnBytes: 2 * 1024 * 1024 * 1024,
    velarosProcessMemoryCriticalBytes: 3 * 1024 * 1024 * 1024,
    modelDiagnosisEnabled: true,
  },
  advancedRuntime: {
    runProfileOverride: 'auto',
    autoMemoryEnabled: true,
    workspaceSandboxEnabled: true,
    contextAttentionRouterEnabled: false,
    contextAttentionRouterMode: 'off',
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
