/** Desktop 持久化配置与设置 IPC 契约。 */

import type { AppLocale } from './protocol'
import type { BrowserAutomationMode, BrowserSearchEngineId } from '@velaros-ai/velaros/browser/contracts'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  OpenRouterRoutingConfig,
  ThinkingDepth,
} from '@velaros-ai/model/contracts'

export interface ChatConfig {
  provider: ChatProviderId
  apiKey: string
  baseURL: string
  model: string
}

export type AuxiliaryModelProviderTarget = '' | ChatProviderId
/** 辅助任务：模型在数据目录的配置文件里指定，开关在设置页。 */
export const AuxiliaryModelTaskIds = ['thinkingTranslation', 'chatSuggestions'] as const
export type AuxiliaryModelTaskId = (typeof AuxiliaryModelTaskIds)[number]

export interface AuxiliaryModelConfig {
  /** 明确配置供应商；空值表示该任务禁用。 */
  provider: AuxiliaryModelProviderTarget
  /** 任务使用的具体模型；空值表示该任务禁用。 */
  model: string
  /** 用户开关；模型配好且打开才执行。 */
  enabled: boolean
}
export type AuxiliaryModelConfigs = Record<AuxiliaryModelTaskId, AuxiliaryModelConfig>

export interface DesktopProjectDiscoveryConfig {
  scanRoots: string[]
  maxDepth: number
  excludeNames: string[]
}
export interface DesktopProjectGitConfig {
  githubToken: string
  privateKeyPath: string
}
export interface DesktopProjectConfig {
  discovery: DesktopProjectDiscoveryConfig
  git: DesktopProjectGitConfig
}
/**
 * 浏览器两个枚举的权威在 `@velaros-ai/velaros/browser/contracts`（浏览器能力的主人）。
 *
 * 这里**只是转出口**，不再复制一份联合类型：此前 IPC 与浏览器包各写一遍，结构等价所以 TS
 * 永远不报错，加一个搜索引擎必然漏改其中一处。渲染层与主进程本来就已各自直接引浏览器包那份，
 * 唯一的重复源是本文件。
 */
export type {
  BrowserAutomationMode,
  BrowserSearchEngineId,
} from '@velaros-ai/velaros/browser/contracts'
export interface DesktopBrowserConfig {
  searchEngine: BrowserSearchEngineId
  automationMode: BrowserAutomationMode
}
export type PermissionConfirmationMode = 'standard-open' | 'never-ask' | 'ask-every-time'
export type SystemNotificationPermissionStatus = 'granted' | 'denied' | 'unknown'
export interface SystemAdvancedRuntimeConfig {
  maxConcurrentSubAgents: number
  productAnalyticsEnabled: boolean
  productAnalyticsNoticeRequired: boolean
  productAnalyticsNoticeResolved: boolean
  productAnalyticsConsentDecision: 'unresolved' | 'allowed' | 'declined'
  productAnalyticsConsentReceiptRecorded: boolean
  workspaceSandboxEnabled: boolean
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
export interface McpServerConfig {
  name: string
  command: string
  args: string[]
  env: Record<string, string>
  cwd: Nullable<string>
  enabled: boolean
  autoApprove: boolean | string[]
}
export interface SystemConfig {
  thinkingDepth: ThinkingDepth
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  openRouter: OpenRouterRoutingConfig
  auxiliaryModels: AuxiliaryModelConfigs
  memory: SystemMemoryConfig
  advancedRuntime: SystemAdvancedRuntimeConfig
  mcpServers: McpServerConfig[]
}
export interface RendererPreferences {
  locale: AppLocale
  debugFeaturesEnabled: boolean
  showTranslationKeys: boolean
  primaryColor: string
}
