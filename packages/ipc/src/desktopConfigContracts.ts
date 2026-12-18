/** Desktop 持久化配置与设置 IPC 契约。 */

import type { BrowserSearchEngineId } from '@velaros-ai/capabilities/browser/contracts'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  OpenRouterRoutingConfig,
} from '@velaros-ai/velaros/model/contracts'

import type { MemoryProviderId } from './desktopMemoryContracts'
import type { AppLocale } from './protocol'

export interface ChatConfig {
  provider: ChatProviderId
  model: string
}

type AuxiliaryModelProviderTarget = '' | ChatProviderId
/** 辅助任务模型可在数据目录的配置文件覆盖，缺省跟随当前聊天。 */
export const AuxiliaryModelTaskIds = [
  'thinkingTranslation',
  'chatSuggestions',
  'assistant',
] as const
export type AuxiliaryModelTaskId = (typeof AuxiliaryModelTaskIds)[number]

export interface AuxiliaryModelConfig {
  /** 仅项目助手可使用。省略即未授权。 */
  automaticMemory?: boolean
  /** 设置页控制辅助任务是否执行。 */
  enabled: boolean
  /** 与 model 一起填写时覆盖当前聊天供应商。 */
  provider: AuxiliaryModelProviderTarget
  /** 与 provider 一起填写时覆盖当前聊天模型。 */
  model: string
}
export type AuxiliaryModelConfigs = Record<AuxiliaryModelTaskId, AuxiliaryModelConfig>

/** 浏览器偏好；内部与外部页面由执行会话的资源装配决定。 */
export interface DesktopBrowserConfig {
  searchEngine: BrowserSearchEngineId
}
export type PermissionConfirmationMode = 'standard-open' | 'never-ask'
export type SystemNotificationPermissionStatus = 'granted' | 'denied' | 'unknown'
export interface SystemAdvancedRuntimeConfig {
  /** auto 跟随 Runtime 评测默认，显式值用于按模型覆盖。 */
  toolProtocol: 'auto' | 'tools' | 'text'
  productAnalyticsEnabled: boolean
  productAnalyticsNoticeRequired: boolean
  productAnalyticsNoticeResolved: boolean
  productAnalyticsConsentDecision: 'unresolved' | 'allowed' | 'declined'
  productAnalyticsConsentReceiptRecorded: boolean
  systemNotificationsEnabled: boolean
  systemNotificationsPermissionStatus: SystemNotificationPermissionStatus
  permissionConfirmationMode: PermissionConfirmationMode
}
export interface SystemMemoryConfig {
  /** 长期记忆总开关：关掉后对话里不再读写记忆，已有的记忆留在盘上。 */
  enabled: boolean
  /** 成员记忆提供方，每次执行固定此选择。 */
  provider: MemoryProviderId
  /** 普通对话独立选择提供方，默认本地。 */
  userProvider: MemoryProviderId
  /** Mem0 Cloud 使用项目专属 API key；不属于 Person 身份快照。 */
  mem0: { apiKey: string }
}
export type DesktopUpdateChannel = 'stable' | 'canary'
export type DesktopUpdatePolicy = 'optional' | 'required'
export interface SystemConfig {
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  openRouter: OpenRouterRoutingConfig
  auxiliaryModels: AuxiliaryModelConfigs
  memory: SystemMemoryConfig
  advancedRuntime: SystemAdvancedRuntimeConfig
}
export interface RendererPreferences {
  locale: AppLocale
  debugFeaturesEnabled: boolean
  showTranslationKeys: boolean
  primaryColor: string
}
export type WebSearchProvider = 'browser' | 'tavily' | 'custom'

interface CustomWebSearchEndpoint {
  endpoint: string
}

export interface WebSearchSettings {
  provider: WebSearchProvider
  tavilyConfigured: boolean
  custom: Nullable<CustomWebSearchEndpoint>
}

export type WebSearchSettingsUpdate =
  | { action: 'select'; provider: WebSearchProvider }
  | { action: 'save'; provider: 'tavily'; apiKey: string }
  | ({ action: 'save'; provider: 'custom'; apiKey: string } & CustomWebSearchEndpoint)
  | { action: 'remove'; provider: 'tavily' | 'custom' }
