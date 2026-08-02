import type {
  ChatConfig,
  DesktopBrowserConfig,
  DesktopProjectConfig,
  RendererPreferences,
  SystemConfig,
} from '@velaros/ipc'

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
  toolPermissionReviewRequired: false,
  prompt: { segmentOverrides: [] },
  providerRuntimeConfigs: createDesktopDefaultProviderRuntimeConfigs(),
  openRouter: { useFreeModelsForDebug: false },
  knowledgeEmbedding: { provider: 'auto', model: '' },
  contextSummarizer: { provider: 'chat-config', model: '' },
  auxiliaryModels: createDefaultAuxiliaryModelConfigs(),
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
    // 出厂权威层 = 文件后端：人可读、可手改、可 diff，且零依赖（不装任何东西也全功能）。
    // 存量用户不受此默认影响——配置迁移 002 在升级那一次把他们显式钉回 `['tree']`，
    // 树数据零删除零隐藏（§九 9.6/9.7）。
    storeBackends: ['files'],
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
    agentEnginesEnabled: false,
    workspaceSandboxEnabled: false,
    systemNotificationsEnabled: false,
    systemNotificationsPermissionStatus: 'unknown',
    permissionConfirmationMode: 'standard-open',
  },
  // 空对象 = 全部吃 agent 包 `resolveContextGovernanceConfig` 的默认值。
  // 刻意不在壳里复制一份阈值：默认值单源在治理器那一侧（见 SystemContextGovernanceConfig 注释）。
  contextGovernance: {},
  mcpServers: [],
}

export const DefaultProjectConfig: DesktopProjectConfig = {
  discovery: { scanRoots: [], maxDepth: 5, excludeNames: [] },
  git: { githubToken: '', privateKeyPath: '', sshKeyPath: '' },
}

export const DefaultBrowserConfig: DesktopBrowserConfig = {
  searchEngine: 'google',
  automationMode: 'webview',
}

export const DefaultRendererPreferences: RendererPreferences = {
  locale: 'zh-CN',
  debugFeaturesEnabled: false,
  showTranslationKeys: false,
  primaryColor: '#333366',
}
