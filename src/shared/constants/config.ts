import {
  DefaultBrowserAutomationMode,
  DefaultBrowserSearchEngine,
} from '@velaros-ai/velaros/browser/contracts'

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
    thinkingTranslation: { provider: '', model: '', enabled: false },
    gitCommitMessage: { provider: '', model: '' },
    subAgentGuidanceRelay: { provider: '', model: '' },
    chatSuggestions: { provider: '', model: '', enabled: false },
    webAgentDispatch: { provider: '', model: '' },
    editorTabCompletion: { provider: '', model: '' },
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
}

export const DefaultSystemConfig: SystemConfig = {
  thinkingDepth: 'balanced',
  providerRuntimeConfigs: createDesktopDefaultProviderRuntimeConfigs(),
  openRouter: { useFreeModelsForDebug: false },
  memoryEmbedding: { provider: 'auto', model: '' },
  auxiliaryModels: createDefaultAuxiliaryModelConfigs(),
  appResourcePlugins: { disabled: [] },
  memory: {
    enabled: true,
    backgroundGrowthEnabled: true,
    allowBatteryGrowth: false,
    automaticDeepRecallEnabled: true,
    capture: { chat: true, workspace: true, computerUse: true, execution: true },
    // 出厂权威层 = 文件后端：人可读、可手改、可 diff，且零依赖（不装任何东西也全功能）。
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
    workspaceSandboxEnabled: false,
    systemNotificationsEnabled: false,
    systemNotificationsPermissionStatus: 'unknown',
    permissionConfirmationMode: 'standard-open',
  },
  mcpServers: [],
}

export const DefaultProjectConfig: DesktopProjectConfig = {
  discovery: { scanRoots: [], maxDepth: 5, excludeNames: [] },
  git: { githubToken: '', privateKeyPath: '' },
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
