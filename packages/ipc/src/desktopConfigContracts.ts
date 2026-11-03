/** Desktop 持久化配置与设置 IPC 契约。 */

import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  OpenRouterRoutingConfig,
} from '@velaros-ai/velaros/model/contracts'
import type { BrowserSearchEngineId } from '@velaros-ai/velaros/browser/contracts'

import type { AppLocale } from './protocol'

export interface ChatConfig {
  provider: ChatProviderId
  apiKey: string
  baseURL: string
  model: string
}

type AuxiliaryModelProviderTarget = '' | ChatProviderId
/** 辅助任务模型可在数据目录的配置文件覆盖，缺省跟随当前聊天。 */
export const AuxiliaryModelTaskIds = ['thinkingTranslation', 'chatSuggestions'] as const
export type AuxiliaryModelTaskId = (typeof AuxiliaryModelTaskIds)[number]

export interface AuxiliaryModelConfig {
  /** 设置页控制辅助任务是否执行。 */
  enabled: boolean
  /** 与 model 一起填写时覆盖当前聊天供应商。 */
  provider: AuxiliaryModelProviderTarget
  /** 与 provider 一起填写时覆盖当前聊天模型。 */
  model: string
}
export type AuxiliaryModelConfigs = Record<AuxiliaryModelTaskId, AuxiliaryModelConfig>

/**
 * 浏览器两个枚举的权威在 `@velaros-ai/velaros/browser/contracts`（浏览器能力的主人）。
 *
 * 这里**只是转出口**，不再复制一份联合类型：此前 IPC 与浏览器包各写一遍，结构等价所以 TS
 * 永远不报错，加一个搜索引擎必然漏改其中一处。渲染层与主进程本来就已各自直接引浏览器包那份，
 * 唯一的重复源是本文件。
 */
export type { BrowserSearchEngineId } from '@velaros-ai/velaros/browser/contracts'
/** 浏览器设置。用内置还是外部浏览器不是设置：浏览器工作区用内置的，别的工作区用外部的。 */
export interface DesktopBrowserConfig {
  searchEngine: BrowserSearchEngineId
  previewWindowEnabled: boolean
}
export type PermissionConfirmationMode = 'standard-open' | 'never-ask'
export type SystemNotificationPermissionStatus = 'granted' | 'denied' | 'unknown'
export interface SystemAdvancedRuntimeConfig {
  /** auto 跟随 Runtime 评测默认，显式值用于按模型覆盖。 */
  toolProtocol: 'auto' | 'tools' | 'text'
  /** 标准交付保持实际核查范围；独立复核在交付前增加模型审查。 */
  completionPolicy: 'standard' | 'model-review'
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
