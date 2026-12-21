import type {
  ChatConfig,
  DesktopBrowserConfig,
  RendererPreferences,
  SystemConfig,
} from '@velaros/ipc'

import { DefaultBrowserSearchEngine } from '@velaros-ai/capabilities/browser/contracts'

import {
  createDesktopDefaultProviderRuntimeConfigs,
  getDesktopModelProviderPreset,
  resolveDesktopProviderModel,
} from '../DesktopModelCatalog'

// Velar 需要 Cloud 逐账号授权，不能作为尚未登录/尚未授权安装的静态出厂选择。
const DefaultChatProviderId = 'openrouter' as const
const DefaultChatProvider = getDesktopModelProviderPreset(DefaultChatProviderId)

export const DefaultChatConfig: ChatConfig = {
  provider: DefaultChatProviderId,
  model: resolveDesktopProviderModel(DefaultChatProviderId, DefaultChatProvider.defaultModel),
}

export const DefaultSystemConfig: SystemConfig = {
  providerRuntimeConfigs: createDesktopDefaultProviderRuntimeConfigs(),
  openRouter: { useFreeModelsForDebug: false },
  auxiliaryModel: {
    enabled: true,
    provider: '',
    model: '',
    automaticMemory: true,
    thinkingTranslation: false,
  },
  memory: { enabled: true, provider: 'local', userProvider: 'local', mem0: { apiKey: '' } },
  advancedRuntime: {
    toolProtocol: 'auto',
    productAnalyticsEnabled: true,
    productAnalyticsNoticeRequired: false,
    productAnalyticsNoticeResolved: false,
    productAnalyticsConsentDecision: 'unresolved',
    productAnalyticsConsentReceiptRecorded: false,
    systemNotificationsEnabled: false,
    systemNotificationsPermissionStatus: 'unknown',
    permissionConfirmationMode: 'standard-open',
  },
}

/** 出厂值单源在浏览器包（`BrowserConfigDefaults`）；这里只做形状装配，不再写第二份字面量。 */
export const DefaultBrowserConfig: DesktopBrowserConfig = {
  searchEngine: DefaultBrowserSearchEngine,
}

export const DefaultRendererPreferences: RendererPreferences = {
  locale: 'zh-CN',
  debugFeaturesEnabled: false,
  showTranslationKeys: false,
  primaryColor: '#2563eb',
}
