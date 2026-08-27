import {
  DefaultBrowserAutomationMode,
  DefaultBrowserSearchEngine,
} from '@velaros-ai/browser/core/contracts'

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

/**
 * 辅助任务表出厂值。
 *
 * `enabled` 只在可切换任务上存在（契约 `ToggleableAuxiliaryModelTaskIds`）。思考翻译和下一步
 * 建议均出厂关闭：前者会为每条思考追加一次模型调用，后者应由用户按需主动开启。
 */
function createDefaultAuxiliaryModelConfigs(): SystemConfig['auxiliaryModels'] {
  return {
    thinkingTranslation: { provider: 'chat-config', model: '', enabled: false },
    gitCommitMessage: { provider: 'chat-config', model: '' },
    subAgentGuidanceRelay: { provider: 'chat-config', model: '' },
    sessionHandoffBrief: { provider: 'chat-config', model: '' },
    chatSuggestions: { provider: 'chat-config', model: '', enabled: false },
    webAgentDispatch: { provider: 'chat-config', model: '' },
    editorTabCompletion: { provider: 'chat-config', model: '' },
  }
}

// Velar 需要 Cloud 逐账号授权，不能作为尚未登录/尚未授权安装的静态出厂选择。
const DefaultChatProviderId = 'openrouter' as const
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
  defaultEditor: 'velaros-light',
  sessionLedgerRead: 'verify',
  disabledToolNames: [],
  prompt: { segmentOverrides: [] },
  providerRuntimeConfigs: createDesktopDefaultProviderRuntimeConfigs(),
  openRouter: { useFreeModelsForDebug: false },
  knowledgeEmbedding: { provider: 'auto', model: '' },
  contextSummarizer: { provider: 'chat-config', model: '' },
  auxiliaryModels: createDefaultAuxiliaryModelConfigs(),
  appResourcePlugins: { disabled: [] },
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
  advancedRuntime: {
    runProfileOverride: 'auto',
    maxConcurrentSubAgents: 4,
    productAnalyticsEnabled: true,
    productAnalyticsNoticeRequired: false,
    productAnalyticsNoticeResolved: false,
    productAnalyticsConsentDecision: 'unresolved',
    productAnalyticsConsentReceiptRecorded: false,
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

/** 出厂值单源在浏览器包（`BrowserConfigDefaults`）；这里只做形状装配，不再写第二份字面量。 */
export const DefaultBrowserConfig: DesktopBrowserConfig = {
  searchEngine: DefaultBrowserSearchEngine,
  automationMode: DefaultBrowserAutomationMode,
}

export const DefaultRendererPreferences: RendererPreferences = {
  locale: 'zh-CN',
  debugFeaturesEnabled: false,
  showTranslationKeys: false,
  primaryColor: '#2563eb',
}
