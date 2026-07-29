import type { ChatConfig, RendererPreferences, SystemConfig } from '@velaros/ipc'

import {
  createDesktopDefaultProviderRuntimeConfigs,
  getDesktopModelProviderPreset,
  resolveDesktopProviderModel,
} from '../model/DesktopModelCatalog'

import { createDefaultTeamModelMatrix } from './team'

function createDefaultAuxiliaryModelConfigs(): SystemConfig['auxiliaryModels'] {
  return {
    thinkingTranslation: { provider: 'chat-config', model: '' },
    gitCommitMessage: { provider: 'chat-config', model: '' },
    subAgentGuidanceRelay: { provider: 'chat-config', model: '' },
    sessionHandoffBrief: { provider: 'chat-config', model: '' },
    chatSuggestions: { provider: 'chat-config', model: '', enabled: true },
    webAgentDispatch: { provider: 'chat-config', model: '' },
    editorTabCompletion: { provider: 'chat-config', model: '' },
  }
}

const DefaultChatProviderId = 'velar' as const
const DefaultChatProvider = getDesktopModelProviderPreset(DefaultChatProviderId)

export const DefaultChatConfig: ChatConfig = {
  provider: DefaultChatProviderId,
  apiKey: '',
  baseURL: DefaultChatProvider.defaultBaseURL,
  model: resolveDesktopProviderModel(DefaultChatProviderId, DefaultChatProvider.defaultModel),
  systemPromptAppend: '',
}

export const DefaultSystemConfig: SystemConfig = {
  thinkingDepth: 'balanced',
  reasoningLanguage: 'auto',
  autoTranslateThinking: false,
  defaultEditor: 'velaros-light',
  sessionLedgerRead: 'verify',
  teamModelMatrix: createDefaultTeamModelMatrix(),
  disabledToolNames: [],
  projectDiscovery: { scanRoots: [], maxDepth: 5, excludeNames: [] },
  git: { githubToken: '', privateKeyPath: '', sshKeyPath: '' },
  prompt: { segmentOverrides: [] },
  providerRuntimeConfigs: createDesktopDefaultProviderRuntimeConfigs(),
  openRouter: { useFreeModelsForDebug: false },
  knowledgeEmbedding: { provider: 'auto', model: '' },
  contextSummarizer: { provider: 'chat-config', model: '' },
  auxiliaryModels: createDefaultAuxiliaryModelConfigs(),
  browser: { searchEngine: 'google', automationMode: 'webview' },
  appResourcePlugins: { disabled: [] },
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
    capture: { chat: true, workspace: true, computerUse: true, execution: true },
    // 权威层保持现状（内置树后端）；切 files-only 是另一批的事，不由配置默认值悄悄发生。
    storeBackends: ['tree'],
    // 开箱无派生索引：语义召回要花嵌入调用，缺席时 recall 退回权威层索引行匹配，功能面不缺。
    derivedIndexBackends: [],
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
