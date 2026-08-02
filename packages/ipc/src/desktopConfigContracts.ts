/** Desktop-owned persisted configuration and settings IPC contracts. */

import type { AppLocale, RunProfileSelectionId } from '@velaros-ai/core/types'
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

export type TeamWorkerType =
  | 'intake'
  | 'planner'
  | 'scout'
  | 'browser'
  | 'executor'
  | 'coder'
  | 'verifier'
  | 'synthesizer'
export type TeamModelProviderTarget = 'auto' | 'chat-config' | ChatProviderId
export interface TeamWorkerModelConfig {
  provider: TeamModelProviderTarget
  model: string
  allowedModels: string[]
}
export type ThinkingDepthModelConfig = Record<TeamWorkerType, TeamWorkerModelConfig>
export type TeamModelMatrix = Record<ThinkingDepth, ThinkingDepthModelConfig>

export interface KnowledgeEmbeddingConfig {
  provider: EmbeddingProviderTarget
  model: string
}
export type ContextSummarizerProviderTarget = 'chat-config' | ChatProviderId
export interface ContextSummarizerConfig {
  provider: ContextSummarizerProviderTarget
  model: string
}
export interface AuxiliaryModelConfig {
  provider: AuxiliaryModelProviderTarget
  model: string
  enabled?: boolean
}
export type AuxiliaryModelConfigs = Record<AuxiliaryModelTaskId, AuxiliaryModelConfig>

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
export type BrowserSearchEngineId = 'google' | 'bing'
export type BrowserAutomationMode = 'webview' | 'external'
export interface DesktopBrowserConfig {
  searchEngine: BrowserSearchEngineId
  automationMode: BrowserAutomationMode
}
export type PermissionConfirmationMode = 'standard-open' | 'never-ask' | 'ask-every-time'
export type ReasoningLanguagePreference = 'auto' | 'zh' | 'en'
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
  /** 治理窗口上限：G = min(模型窗口, cap)。 */
  cap?: number
  /** 尾保护轮数：最近若干轮对话恒以全文投影。 */
  tailProtectTurns?: number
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
  /** epoch 批处理开关（隐藏开关，缓存对照实验专用）。 */
  epochBatching?: boolean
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
export type SessionLedgerReadMode = 'off' | 'verify' | 'authoritative'
export interface SystemConfig {
  thinkingDepth: ThinkingDepth
  reasoningLanguage: ReasoningLanguagePreference
  autoTranslateThinking: boolean
  defaultEditor: SystemDefaultEditorId
  sessionLedgerRead: SessionLedgerReadMode
  teamModelMatrix: TeamModelMatrix
  disabledToolNames: string[]
  /** 工具 identity clean break 后，旧禁用记录尚未由用户重新确认。 */
  toolPermissionReviewRequired: boolean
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
  contextGovernance: SystemContextGovernanceConfig
  mcpServers: McpServerConfig[]
}
export interface RendererPreferences {
  locale: AppLocale
  debugFeaturesEnabled: boolean
  showTranslationKeys: boolean
  primaryColor: string
}
