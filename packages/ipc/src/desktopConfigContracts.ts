/** Desktop 持久化配置与设置 IPC 契约。 */

import type { AppLocale, RunProfileSelectionId } from './protocol'
import type { BrowserAutomationMode, BrowserSearchEngineId } from '@velaros-ai/velaros/browser/contracts'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  OpenRouterRoutingConfig,
  ThinkingDepth,
} from '@velaros-ai/model/contracts'
import type { AppResourcePluginId } from './desktopAppResourceContracts'

export interface ChatConfig {
  provider: ChatProviderId
  apiKey: string
  baseURL: string
  model: string
}

export type EmbeddingProviderTarget = 'auto' | 'chat-config' | ChatProviderId
export type AuxiliaryModelProviderTarget = '' | ChatProviderId
export type AuxiliaryModelTaskId =
  | 'thinkingTranslation'
  | 'gitCommitMessage'
  | 'subAgentGuidanceRelay'
  | 'chatSuggestions'
  | 'webAgentDispatch'
  | 'editorTabCompletion'

export interface MemoryEmbeddingConfig {
  provider: EmbeddingProviderTarget
  model: string
}
/**
 * 带用户可切换开关的辅助任务闭集 —— **`enabled` 轴的唯一权威**。
 *
 * 此前 `enabled?` 挂在全部 7 个任务上，真读它的只有 chatSuggestions 一处；
 * `auxiliaryModels.gitCommitMessage.enabled=false` 是一个长得完全正当、写下去毫无作用的诱饵
 * 字段（给 hook/AI 改配置时尤其致命：它看到统一的轴，按轴写，结果只有一格会响）。
 * 现在轴是结构性的：不在本清单里的任务**类型上就没有** `enabled`，写进 settings.json 会被
 * 归一化丢掉，读它则编译红。要给某个任务加开关 = 把它加进本清单并接上消费点，两步都逃不掉。
 */
export const ToggleableAuxiliaryModelTaskIds = [
  'thinkingTranslation',
  'chatSuggestions',
] as const satisfies readonly AuxiliaryModelTaskId[]
export type ToggleableAuxiliaryModelTaskId = (typeof ToggleableAuxiliaryModelTaskIds)[number]

export function isToggleableAuxiliaryModelTaskId(
  value: unknown
): value is ToggleableAuxiliaryModelTaskId {
  return (ToggleableAuxiliaryModelTaskIds as readonly unknown[]).includes(value)
}

export interface AuxiliaryModelConfig {
  /** 明确配置供应商；空值表示该任务禁用。 */
  provider: AuxiliaryModelProviderTarget
  /** 任务使用的具体模型；空值表示该任务禁用。 */
  model: string
}
export interface ToggleableAuxiliaryModelConfig extends AuxiliaryModelConfig {
  enabled: boolean
}
export type AuxiliaryModelConfigs = {
  [TaskId in AuxiliaryModelTaskId]: TaskId extends ToggleableAuxiliaryModelTaskId
    ? ToggleableAuxiliaryModelConfig
    : AuxiliaryModelConfig
}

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
export type SystemNotificationSource =
  'tool' | 'scheduled-task' | 'execution' | 'background-execution'
export type SystemNotificationUrgency = 'normal' | 'attention'
export type SystemNotificationPermissionStatus = 'granted' | 'denied' | 'unknown'
export type MicrophonePermissionStatus =
  'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown'
export type ScreenRecordingPermissionStatus =
  'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown'
export interface SystemLocalSpeechTranscriptionRequest {
  audioBase64: string
  locale: string
}
export interface SystemLocalSpeechTranscriptionResult {
  text: string
}
export type SystemNotificationSuppressedReason =
  | 'disabled'
  | 'app-focused'
  | 'unsupported'
  | 'permission-denied'
  | 'invalid-request'
  | 'send-failed'
export interface SystemNotificationRequest {
  title: string
  body?: LooseOptional<string>
  source: SystemNotificationSource
  urgency?: SystemNotificationUrgency
  focusMainWindowOnClick?: boolean
}
export interface SystemNotificationResult {
  sent: boolean
  suppressedReason: Nullable<SystemNotificationSuppressedReason>
  message: string
}
export interface SystemAppResourcePluginConfig {
  disabled: AppResourcePluginId[]
}
export interface SystemAdvancedRuntimeConfig {
  runProfileOverride: RunProfileSelectionId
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
  /**
   * LanceDB 插件的向量索引开关（插件 id 在列即开）。当前 Platform 的记忆没有向量层，这一项
   * 只剩插件设置页在读写，随 LanceDB 插件一起清理。
   */
  derivedIndexBackends: string[]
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
  memoryEmbedding: MemoryEmbeddingConfig
  auxiliaryModels: AuxiliaryModelConfigs
  appResourcePlugins: SystemAppResourcePluginConfig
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
