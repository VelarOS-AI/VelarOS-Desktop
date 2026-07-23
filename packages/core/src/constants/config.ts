import { createDefaultProviderRuntimeConfigs } from '@velaros/core/constants/chat'
import { createDefaultTeamModelMatrix } from '@velaros/core/constants/team'
import type { ChatConfig, RendererPreferences, SystemConfig } from '@velaros/core/types'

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
    subAgentGuidanceRelay: {
      provider: 'chat-config',
      model: '',
    },
    sessionHandoffBrief: {
      provider: 'chat-config',
      model: '',
    },
    chatSuggestions: {
      provider: 'chat-config',
      model: '',
      enabled: true,
    },
    // 官网工作区调用 dispatch_agent 时默认沿用 Desktop 既有团队模型路由。
    webAgentDispatch: {
      provider: 'chat-config',
      model: '',
    },
    // 编辑器 Tab 内联补全。默认沿用主聊天服务商与密钥；model 留空表示自动挑该服务商下更快的补全型号。
    editorTabCompletion: {
      provider: 'chat-config',
      model: '',
    },
  }
}

export const DefaultSystemConfig: SystemConfig = {
  thinkingDepth: 'balanced',
  reasoningLanguage: 'auto',
  autoTranslateThinking: false,
  defaultEditor: 'velaros-light',
  // WS2 阶段 C：默认 verify——读账本对比但恒 serve 快照只记账，生产先积累对比遥测。
  sessionLedgerRead: 'verify',
  teamModelMatrix: createDefaultTeamModelMatrix(),
  disabledToolNames: [],
  projectDiscovery: {
    scanRoots: [],
    maxDepth: 5,
    excludeNames: [],
  },
  git: {
    githubToken: '',
    privateKeyPath: '',
    sshKeyPath: '',
  },
  prompt: {
    segmentOverrides: [],
  },
  providerRuntimeConfigs: createDefaultProviderRuntimeConfigs(),
  openRouter: {
    useFreeModelsForDebug: false,
  },
  knowledgeEmbedding: {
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
  appResourcePlugins: {
    disabled: [],
  },
  realtimeAudio: {
    enabled: true,
    provider: 'velar',
    providers: {
      openai: {
        baseURL: 'https://api.openai.com/v1',
        model: 'gpt-realtime-2.1',
        voice: 'marin',
        reasoningEffort: 'low',
      },
      google: {
        baseURL: 'https://generativelanguage.googleapis.com/v1alpha',
        model: 'gemini-3.1-flash-live-preview',
        voice: 'Aoede',
        reasoningEffort: 'low',
      },
    },
  },
  memory: {
    enabled: true,
    backgroundGrowthEnabled: true,
    allowBatteryGrowth: false,
    automaticDeepRecallEnabled: true,
    capture: {
      chat: true,
      workspace: true,
      computerUse: true,
      execution: true,
    },
  },
  proactiveCompanion: {
    enabled: true,
    voiceEnabled: true,
    observeMemory: true,
    quietHoursEnabled: true,
    quietHoursStart: 23,
    quietHoursEnd: 8,
    dailyInterruptionLimit: 6,
    globalCooldownMinutes: 30,
    topicCooldownMinutes: 360,
    upcomingTaskLeadMinutes: 30,
  },
  advancedRuntime: {
    runProfileOverride: 'auto',
    maxConcurrentSubAgents: 4,
    workspaceSandboxEnabled: false,
    systemNotificationsEnabled: false,
    systemNotificationsPermissionStatus: 'unknown',
    permissionConfirmationMode: 'standard-open',
  },
  mcpServers: [],
}

export const DefaultRendererPreferences: RendererPreferences = {
  locale: 'zh-CN',
  debugFeaturesEnabled: false,
  showTranslationKeys: false,
  primaryColor: '#333366',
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
