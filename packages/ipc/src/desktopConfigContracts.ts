/** Desktop 持久化配置与设置 IPC 契约。 */

import type { AppLocale, RunProfileSelectionId } from '@velaros-ai/agent/protocol'
import type {
  BrowserAutomationMode,
  BrowserSearchEngineId,
} from '@velaros-ai/browser/core/contracts'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  OpenRouterRoutingConfig,
  ThinkingDepth,
} from '@velaros-ai/model/contracts'
import type { SystemDefaultEditorId } from '@velaros-ai/system/contracts'

import type { AppResourcePluginId } from './desktopAppResourceContracts'

export interface ChatConfig {
  provider: ChatProviderId
  apiKey: string
  baseURL: string
  model: string
  systemPromptAppend: string
}

export type EmbeddingProviderTarget = 'auto' | 'chat-config' | ChatProviderId
export type AuxiliaryModelProviderTarget = 'chat-config' | ChatProviderId
export type AuxiliaryModelTaskId =
  | 'thinkingTranslation'
  | 'gitCommitMessage'
  | 'subAgentGuidanceRelay'
  | 'sessionHandoffBrief'
  | 'chatSuggestions'
  | 'webAgentDispatch'
  | 'editorTabCompletion'

export interface KnowledgeEmbeddingConfig {
  provider: EmbeddingProviderTarget
  model: string
}
export type ContextSummarizerProviderTarget = 'chat-config' | ChatProviderId
export interface ContextSummarizerConfig {
  provider: ContextSummarizerProviderTarget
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
  provider: AuxiliaryModelProviderTarget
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
export interface PromptSegmentOverride {
  id: string
  enabled: boolean
  reason: Nullable<string>
  updatedAt: number
}
export interface SystemPromptConfig {
  segmentOverrides: PromptSegmentOverride[]
}
export interface DesktopProjectGitConfig {
  githubToken: string
  privateKeyPath: string
  /** @deprecated Use privateKeyPath. */
  sshKeyPath: string
}
export interface DesktopProjectConfig {
  discovery: DesktopProjectDiscoveryConfig
  git: DesktopProjectGitConfig
}
/**
 * 浏览器两个枚举的权威在 `@velaros-ai/browser/core/contracts`（浏览器语义的主人）。
 *
 * 这里**只是转出口**，不再复制一份联合类型：此前 IPC 与浏览器包各写一遍，结构等价所以 TS
 * 永远不报错，加一个搜索引擎必然漏改其中一处。渲染层与主进程本来就已各自直接引浏览器包那份，
 * 唯一的重复源是本文件。
 */
export type {
  BrowserAutomationMode,
  BrowserSearchEngineId,
} from '@velaros-ai/browser/core/contracts'
export interface DesktopBrowserConfig {
  searchEngine: BrowserSearchEngineId
  automationMode: BrowserAutomationMode
}
export type PermissionConfirmationMode = 'standard-open' | 'never-ask' | 'ask-every-time'
export type SystemNotificationSource =
  | 'tool'
  | 'scheduled-task'
  | 'execution'
  | 'background-execution'
export type SystemNotificationUrgency = 'normal' | 'attention'
export type SystemNotificationPermissionStatus = 'granted' | 'denied' | 'unknown'
export type MicrophonePermissionStatus =
  | 'granted'
  | 'denied'
  | 'not-determined'
  | 'restricted'
  | 'unknown'
export type ScreenRecordingPermissionStatus =
  | 'granted'
  | 'denied'
  | 'not-determined'
  | 'restricted'
  | 'unknown'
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
  /** 外部 Claude Code / Codex 会话总门；默认关闭。 */
  agentEnginesEnabled: boolean
  workspaceSandboxEnabled: boolean
  systemNotificationsEnabled: boolean
  systemNotificationsPermissionStatus: SystemNotificationPermissionStatus
  permissionConfirmationMode: PermissionConfirmationMode
}

/**
 * Desktop 连接的一台远程能力主机。
 *
 * 这是宿主级连接配置，不是 Agent Mod 配置：连接成功后，远程工具统一进入 Desktop 的工具注册表，
 * 所有 Agent 通过同一条按需换入机制调用。私钥不在这里，仍由主进程安全存储持有。
 */
export interface SystemRemoteHostConfig {
  enabled: boolean
  label: string
  url: string
  /** 首次配对使用的一次性代码；设备私钥从不经过 renderer 或 settings.json。 */
  pairingCode: string
}
/**
 * 上下文治理 v2 配置面（设计 §7）。**薄透传**：本结构只声明形状，语义权威在 agent 包的
 * `resolveContextGovernanceConfig`——缺省回落、越界钳制、未知档位回落全在那一处。
 *
 * 所以每个字段都是可选的，且这里**不写默认值**：壳复制一份阈值等于给同一个旋钮做两个刻度盘，
 * 漂移的那一刻四条实验臂就失去可比性。用户没配 = 传 undefined = 吃 agent 包的默认。
 *
 * 类型是结构镜像而非 import：`@velaros/ipc` 不依赖 `@velaros-ai/agent`（契约包不拖执行期大包），
 * 形状不一致会在装配点 `ContextGovernanceSessionRegistry({ config })` 当场类型报错。
 */
export interface SystemContextGovernanceConfig {
  /**
   * 治理窗口的**上限**：`G = min(cap, 送核门余量)`。
   *
   * 量纲统一批起 G 不再取「模型窗口与 cap 的较小者」，而是从送核门的可用窗口扣掉固定开销后
   * 的余量导出（推导单源在 agent 包 `residency/governanceWindow.ts`）；cap 只负责把超大窗口
   * 下的 G 锁回可治理的量级。
   */
  cap?: number
  /** 尾保护轮数：最近若干轮对话恒以全文投影。 */
  tailProtectTurns?: number
  /** 尾保护条数：最近若干条记录（与轮数取交集）。0 = 尾保护关闭。 */
  tailProtectMaxRecords?: number
  /** epoch 触发水位（占 G 的百分比）。 */
  epochTriggerPercent?: number
  /** epoch 目标水位（占 G 的百分比）。 */
  epochTargetPercent?: number
  /** 反空转：预计节省低于该百分比则跳过本次 epoch。 */
  minEpochSavingPercent?: number
  admission?: {
    inlineMaxChars?: number
    userInlineMaxChars?: number
    excerptMaxChars?: number
  }
  instruments?: {
    /** I1 规则骨架（免费、保关键场）。 */
    skeleton?: boolean
    /** I2 LLM 蒸馏档位：`off` | `aux` | `main` | `adaptive`。 */
    distill?: string
  }
  /** I0 机械逐出的选段阈值。 */
  eviction?: {
    /** 低锚密度阈值（每千字符）；必须低于 `distillation.adaptive.maxAnchorDensityPerKiloChar`。 */
    lowAnchorDensityPerKiloChar?: number
    /** 可重取记录落后当前轮多少轮才算陈旧。 */
    staleRefetchableTurnDistance?: number
  }
  /** 转交（handoff）布防阈值。 */
  handoff?: {
    /** 连续多少次低收益 epoch 才认为"压不下去了"。 */
    lowSavingStreak?: number
    /** post-epoch 占用高于该百分比（占 G）才布防转交。 */
    occupancyPercent?: number
  }
  /** I2 蒸馏的成本护栏与 adaptive 判据（档位在 `instruments.distill`）。 */
  distillation?: {
    maxSegmentsPerEpoch?: number
    maxInputChars?: number
    targetChars?: number
    timeoutMs?: number
    maxRequiredAnchors?: number
    minSegmentChars?: number
    adaptive?: {
      minShortfallPercent?: number
      minNarrativeChars?: number
      maxAnchorDensityPerKiloChar?: number
      minSavingToCostRatio?: number
      amortizationRequests?: number
    }
  }
  /** 活动尾的 context-dashboard 块（模型本体感知）。 */
  dashboard?: boolean
}
export interface SystemMemoryCaptureConfig {
  chat: boolean
  workspace: boolean
  computerUse: boolean
  execution: boolean
}
export interface SystemMemoryConfig {
  enabled: boolean
  backgroundGrowthEnabled: boolean
  allowBatteryGrowth: boolean
  automaticDeepRecallEnabled: boolean
  capture: SystemMemoryCaptureConfig
  /**
   * **权威层**后端 id 优先序（首个已注册的胜出）；一个都没注册时回落到内置树后端。
   *
   * 是优先序而不是单选：后端由 mod 装/卸，写死一个 id 会让「装的那个没起来」变成「记忆没了」。
   */
  storeBackends: string[]
  /**
   * **派生索引**后端 id（§九 9.2 的可摘加速器；空 = 纯权威层，与没有叠加编排逐字等价）。
   *
   * 与 {@link storeBackends} 分开是因为基数不同：权威层单选（谁是真相），派生层多选可空
   * （装了几个加速器）。开箱为空——派生索引要花嵌入调用，成本不该由没要它的人默认承担。
   */
  derivedIndexBackends: string[]
}
export interface SystemProactiveCompanionConfig {
  enabled: boolean
  voiceEnabled: boolean
  observeMemory: boolean
  quietHoursEnabled: boolean
  quietHoursStart: number
  quietHoursEnd: number
  dailyInterruptionLimit: number
  globalCooldownMinutes: number
  topicCooldownMinutes: number
  upcomingTaskLeadMinutes: number
}
export type SystemOpenAIRealtimeAudioVoice =
  | 'alloy'
  | 'ash'
  | 'ballad'
  | 'coral'
  | 'echo'
  | 'sage'
  | 'shimmer'
  | 'verse'
  | 'marin'
  | 'cedar'
export type SystemRealtimeAudioReasoningEffort = 'low' | 'medium' | 'high'
export type SystemRealtimeAudioProviderId = 'velar' | 'openai' | 'google'
export type SystemDirectRealtimeAudioProviderId = Exclude<SystemRealtimeAudioProviderId, 'velar'>
export type SystemRealtimeAudioTransport =
  | 'openai-webrtc'
  | 'velar-openai-webrtc'
  | 'gemini-live-websocket'
export interface SystemRealtimeAudioProviderConfig {
  baseURL: string
  model: string
  voice: string
  reasoningEffort: SystemRealtimeAudioReasoningEffort
}
export type SystemRealtimeAudioProviderConfigs = Record<
  SystemDirectRealtimeAudioProviderId,
  SystemRealtimeAudioProviderConfig
>
export interface SystemRealtimeAudioConfig {
  enabled: boolean
  provider: SystemRealtimeAudioProviderId
  providers: SystemRealtimeAudioProviderConfigs
}
export interface RealtimeAudioSettingsSnapshot extends SystemRealtimeAudioConfig {
  apiKeyConfigured: Record<SystemDirectRealtimeAudioProviderId, boolean>
}
export interface RealtimeAudioSettingsUpdateRequest {
  config: SystemRealtimeAudioConfig
  apiKey?: string
  apiKeyProvider?: SystemDirectRealtimeAudioProviderId
  clearApiKey?: boolean
}
export interface RealtimeAudioClientSecretRequest {
  safetyIdentifier?: string
}
export interface RealtimeAudioClientSecret {
  provider: SystemRealtimeAudioProviderId
  transport: SystemRealtimeAudioTransport
  value: string
  expiresAt: number
  realtimeEndpoint: string
  model: string
  voice: string
  reasoningEffort: SystemRealtimeAudioReasoningEffort
  accountId?: string
  companionContext?: string
}
export interface RealtimeAudioWebRtcCallRequest {
  sdp: string
  safetyIdentifier?: string
}
export interface RealtimeAudioWebRtcCallResponse {
  sdp: string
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
export type SessionLedgerReadMode = 'off' | 'verify'
export interface SystemConfig {
  thinkingDepth: ThinkingDepth
  defaultEditor: SystemDefaultEditorId
  sessionLedgerRead: SessionLedgerReadMode
  disabledToolNames: string[]
  prompt: SystemPromptConfig
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  openRouter: OpenRouterRoutingConfig
  knowledgeEmbedding: KnowledgeEmbeddingConfig
  contextSummarizer: ContextSummarizerConfig
  auxiliaryModels: AuxiliaryModelConfigs
  appResourcePlugins: SystemAppResourcePluginConfig
  realtimeAudio: SystemRealtimeAudioConfig
  memory: SystemMemoryConfig
  proactiveCompanion: SystemProactiveCompanionConfig
  advancedRuntime: SystemAdvancedRuntimeConfig
  remoteHost: SystemRemoteHostConfig
  contextGovernance: SystemContextGovernanceConfig
  mcpServers: McpServerConfig[]
}
export interface RendererPreferences {
  locale: AppLocale
  debugFeaturesEnabled: boolean
  showTranslationKeys: boolean
  primaryColor: string
}
