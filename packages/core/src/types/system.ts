import type { WorkspaceRootSource } from '../constants/workspaceSpaces'

import type { AppResourcePluginId } from './appResourcePlugin'
import type { RunProfileSelectionId } from './runProfile'
import type { TeamModelMatrix, ThinkingDepth } from './team'
import type { ToolCategoryId } from './tool'
import type {
  WorkspaceCommandResult,
  WorkspaceFileEntry,
  WorkspaceGitBranch,
  WorkspaceGitCommitResult,
  WorkspaceGitDiffOptions,
  WorkspaceGitDiffResult,
  WorkspaceGitFileAction,
  WorkspaceGitFileActionResult,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitLineStats,
  WorkspaceGitLogEntry,
  WorkspaceGitLogOptions,
  WorkspaceGitRemoteAction,
  WorkspaceGitRemoteActionResult,
  WorkspaceGitRestoreResult,
  WorkspaceGitStatusResult,
  WorkspacePathMatchMode,
  WorkspaceSearchMatch,
  WorkspaceVerificationSummary,
} from './workspace'

export type AppLocale = 'zh-CN' | 'en-US'

export interface AppOpenWorkbenchWindowRequest {
  projectId?: LooseOptional<string>
  projectRootPath?: LooseOptional<string>
  projectName?: LooseOptional<string>
}

export interface AppOpenFileHistoryWindowRequest {
  sessionId?: LooseOptional<string>
  projectRoot: string
  path: string
  mode: 'local' | 'git'
}

export type BuiltInChatProviderId =
  | 'velar'
  | 'openrouter'
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'deepseek'
  | 'xai'
  | 'qwen'
  | 'moonshot'
  | 'zhipu'
  | 'mistral'
  | 'minimax'
  | 'groq'
  | 'volcengine'
  | 'ollama'
  | 'lmstudio'
  | 'freellmapi'
  | 'custom'
declare const InjectedChatProviderIdBrand: unique symbol
export type InjectedChatProviderId = string & {
  readonly [InjectedChatProviderIdBrand]: true
}
export type ChatProviderId = BuiltInChatProviderId | InjectedChatProviderId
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
export type SystemDefaultEditorId =
  | 'velaros-light'
  | 'system'
  | 'visual-studio-code'
  | 'cursor'
  | 'windsurf'
  | 'trae'
  | 'zed'
  | 'webstorm'
  | 'sublime-text'
export type BuiltInAgentRoleId = 'chat' | 'operator' | 'architect' | 'coder' | 'browser'
export type AgentRoleId = BuiltInAgentRoleId | 'primary-agent'
export type AgentRoleWorkspacePolicy = 'ignore' | 'prefer' | 'require'
export type WorkflowType = 'chat' | 'system-task' | 'coding-task' | 'architecture-task'
export type AgentRoleExpectedOutputKind = 'conversation' | 'task-result' | 'plan' | 'implementation'

export interface AgentRoleProfileConfig {
  id: AgentRoleId
  label: string
  description: string
  skillMarkdown: string
  toolNames: string[]
  workspacePolicy: AgentRoleWorkspacePolicy
  allowedNextRoles?: AgentRoleId[]
}

export interface AgentDelegationContract {
  title: string
  objective: string
  targetRoleId: AgentRoleId
  authorizedContext?: string
  authorizedToolCategories: ToolCategoryId[]
  expectedOutput: AgentRoleExpectedOutputKind
  canDelegateFurther: boolean
  delegatedByRoleId: AgentRoleId
  identity?: string
}

export interface AgentProviderRuntimeConfig {
  provider: ChatProviderId
  enabled: boolean
  apiKey: string
  baseURL: string
  defaultModel: string
  providerScript?: LooseOptional<ProviderScriptManifest>
  adapter?: LooseOptional<AgentProviderAdapterConfig>
}

/** 由本地 provider script 注入，并随运行配置只读下发给 renderer 的展示/能力描述。 */
export interface ProviderScriptManifest {
  id: ChatProviderId
  label: string
  description: string
  defaultBaseURL: string
  defaultApiKey: string
  apiKeyOptional: boolean
  baseURLConfigurable: boolean
  enabledByDefault: boolean
  defaultModel: string
  models: ProviderModelCatalogEntry[]
  embeddingModel?: LooseOptional<string>
  embeddingModelLocked?: LooseOptional<boolean>
  inlineCompletionModel?: LooseOptional<string>
}

export type ProviderCapabilityKind =
  | 'language.generate'
  | 'embedding.create'
  | 'web.search'
  | 'research.deep'
  | 'file.input'
  | 'file.output'
  | 'image.generate'
  | 'code.complete'

export interface ProviderCapabilityDescriptor {
  kind: ProviderCapabilityKind
  execution: 'provider' | 'client'
  optional: boolean
  streaming?: boolean
  inputMediaTypes?: string[]
  outputMediaTypes?: string[]
}

export interface AgentProviderAdapterConfig {
  kind: 'js'
  providerId: string
  filename: string
  source: string
}

export interface OpenRouterRoutingConfig {
  useFreeModelsForDebug: boolean
}

export type OpenRouterProviderSortMode = 'price' | 'throughput' | 'latency'
export type OpenRouterProviderSortPartition = 'model' | 'none'

export interface OpenRouterProviderSortPreference {
  by: OpenRouterProviderSortMode
  partition?: OpenRouterProviderSortPartition
}

export interface OpenRouterProviderRoutingPreferences {
  sort?: OpenRouterProviderSortMode | OpenRouterProviderSortPreference
  allow_fallbacks?: boolean
  require_parameters?: boolean
  data_collection?: 'allow' | 'deny'
  only?: string[]
  ignore?: string[]
}

export interface OpenRouterModelRequestOptions {
  allowedModels?: string[]
  useFreeModelsForDebug?: boolean
  providerPreferences?: OpenRouterProviderRoutingPreferences
}

export interface ModelRequestPolicy {
  temperature?: number
  topP?: number
  maxOutputTokens?: number
}

/** 仅在一次 VelarOS 执行中有效，不会转发给普通模型厂商。 */
export interface ModelRequestRuntimeContext {
  sessionId?: string
}

export interface ModelRequestOptions {
  openRouter?: OpenRouterModelRequestOptions
  providerOptions?: Record<string, unknown>
  requestPolicy?: ModelRequestPolicy
  runtimeContext?: ModelRequestRuntimeContext
}

export interface KnowledgeEmbeddingConfig {
  provider: EmbeddingProviderTarget
  model: string
}

/** 上下文语义压缩摘要模型的服务商取向。'chat-config' 表示沿用主对话模型。 */
export type ContextSummarizerProviderTarget = 'chat-config' | ChatProviderId

/**
 * 上下文语义压缩（多级压缩第二级）所用的摘要模型配置。
 * 默认 provider='chat-config'：直接复用主对话模型。指定服务商 + 模型可挂一个更便宜/更快的小模型；
 * 所选服务商缺密钥或解析回退到服务商池时，自动 fallback 回主对话模型。
 */
export interface ContextSummarizerConfig {
  provider: ContextSummarizerProviderTarget
  model: string
}

export interface AuxiliaryModelConfig {
  provider: AuxiliaryModelProviderTarget
  model: string
  /** 可选的任务级开关；未声明的辅助任务保持现有启用行为。 */
  enabled?: boolean
}

export type AuxiliaryModelConfigs = Record<AuxiliaryModelTaskId, AuxiliaryModelConfig>

export type ToolApprovalRiskLevel = 'low' | 'high'

export interface SystemProjectDiscoveryConfig {
  scanRoots: string[]
  maxDepth: number
  excludeNames: string[]
}

export interface ProviderModelCatalogEntry {
  id: string
  label: string
  contextWindow?: number
  available?: boolean
  minPlan?: string
}

export interface ProviderModelCatalog {
  provider: ChatProviderId
  source: 'remote' | 'preset'
  models: ProviderModelCatalogEntry[]
  fetchedAt: number
  error?: LooseOptional<string>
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

export interface SystemGitConfig {
  githubToken: string
  privateKeyPath: string
  /** @deprecated 请使用 privateKeyPath；保留给旧持久化配置与项目级调用方迁移。 */
  sshKeyPath: string
}

export type BrowserSearchEngineId = 'google' | 'bing'
export type BrowserAutomationMode = 'webview' | 'external'

export interface SystemBrowserConfig {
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
/** 系统麦克风权限状态（语音输入所需）。对应 Electron getMediaAccessStatus('microphone')。 */
export type MicrophonePermissionStatus =
  | 'granted'
  | 'denied'
  | 'not-determined'
  | 'restricted'
  | 'unknown'

export interface SystemLocalSpeechTranscriptionRequest {
  /** 16 kHz、单声道、16-bit PCM WAV 的 Base64 数据。 */
  audioBase64: string
  /** BCP-47 语言标签，如 zh-CN；运行时会归一到 Whisper 语言码。 */
  locale: string
}

export interface SystemLocalSpeechTranscriptionResult {
  text: string
}
/** macOS 屏幕录制权限状态（Computer Use 截屏所需）。对应 Electron getMediaAccessStatus('screen')。 */
export type ScreenRecordingPermissionStatus =
  | 'granted'
  | 'denied'
  | 'not-determined'
  | 'restricted'
  | 'unknown'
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
  /** 用户在插件市场停用的资源插件（默认全部启用）。 */
  disabled: AppResourcePluginId[]
}

export interface SystemAdvancedRuntimeConfig {
  runProfileOverride: RunProfileSelectionId
  /** 单次执行内子智能体最大并发数（1-16）；缺省 4。 */
  maxConcurrentSubAgents: number
  workspaceSandboxEnabled: boolean
  /** 用户不在 VelarOS 前台时，允许后台任务通过 OS 通知提醒。 */
  systemNotificationsEnabled: boolean
  /** Electron/OS 通知授权状态；只有 granted 时才允许开启系统通知。 */
  systemNotificationsPermissionStatus: SystemNotificationPermissionStatus
  permissionConfirmationMode: PermissionConfirmationMode
}

/** 记忆树第一版的运行配置；可视化后置，但采集、整理和召回链路由此统一治理。 */
export interface SystemMemoryCaptureConfig {
  chat: boolean
  workspace: boolean
  computerUse: boolean
  execution: boolean
}

export interface SystemMemoryConfig {
  /** 自动记忆总开关。关闭后停止采集新 Evidence，已有记忆仍可手动召回。 */
  enabled: boolean
  /** 是否允许即时及空闲 MemoryDream 自动整理；手动“现在整理”不受影响。 */
  backgroundGrowthEnabled: boolean
  /** 空闲整理是否允许在电池供电时运行。 */
  allowBatteryGrowth: boolean
  /** 普通自动召回无结果时是否自动尝试深层记忆。 */
  automaticDeepRecallEnabled: boolean
  capture: SystemMemoryCaptureConfig
}

/** 哈吉米主动陪伴的观察、注意力预算与发声策略；所有观察仅消费 VelarOS 本地状态。 */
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

/** OpenAI Realtime 当前内置音色；其他厂商仍允许填写自己的音色名称。 */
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

/**
 * 哈基米实时语音使用的独立运行配置。
 *
 * 每个厂商的 API Key 都不属于此对象：它们由主进程分别持有，renderer 只会收到
 * 是否已配置和厂商签发的短期凭据，避免把长期凭据带进页面环境。
 */
export interface SystemRealtimeAudioConfig {
  enabled: boolean
  provider: SystemRealtimeAudioProviderId
  providers: SystemRealtimeAudioProviderConfigs
}

/** 设置页读取的脱敏快照。 */
export interface RealtimeAudioSettingsSnapshot extends SystemRealtimeAudioConfig {
  apiKeyConfigured: Record<SystemDirectRealtimeAudioProviderId, boolean>
}

/** 设置页更新请求；apiKey 省略表示保留现有密钥。 */
export interface RealtimeAudioSettingsUpdateRequest {
  config: SystemRealtimeAudioConfig
  apiKey?: string
  apiKeyProvider?: SystemDirectRealtimeAudioProviderId
  clearApiKey?: boolean
}

/** renderer 建立哈基米 WebRTC 会话前向主进程申请的短期凭据。 */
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
  /** Velar 托管线路的当前账号作用域，用于本机用量隔离。 */
  accountId?: string
  /** 本机 Memory Tree 生成的有界灵魂上下文；只在建立会话时发给当前模型。 */
  companionContext?: string
}

/** Velar 托管 WebRTC 信令请求；账号令牌由主进程附加，renderer 只提交 SDP。 */
export interface RealtimeAudioWebRtcCallRequest {
  sdp: string
  safetyIdentifier?: string
}

export interface RealtimeAudioWebRtcCallResponse {
  sdp: string
}

/** Settings IPC 使用的只读记忆树诊断快照。 */
export interface MemoryTreeDiagnosticsSnapshot {
  evidenceCount: number
  conceptCount: number
  episodeCount: number
  claimCount: number
  relationCount: number
  treeNodeCount: number
  dreamRunCount: number
  ingestFrontier: number
  dreamFrontier: number
  treeVersion: number
  pendingEvidenceCount: number
  stalledDreamRunCount: number
}

export interface MemoryTreeDreamRunSummary {
  runId: string
  state: 'committed' | 'skipped' | 'failed' | 'cancelled'
  candidateCount: number
  acceptedCount: number
  rejectedCount: number
  treeVersionBefore: number
  treeVersionAfter: number
}

/** Desktop 安装包在构建时固定的更新通道；客户端运行时只读。 */
export type DesktopUpdateChannel = 'stable' | 'canary'
export type DesktopUpdatePolicy = 'optional' | 'required'

/**
 * 单个外部 MCP 工具服务器的接入声明（宪章 §2 第③工具接入通道）。
 *
 * 经 stdio 拉起一个进程外工具服务器，其工具由 MCP 适配器翻译为标准工具描述符注册进
 * 工具注册表，与内置工具走同一条执行路（同一执行器 / 审批端口）。SSE/HTTP 传输暂未实现。
 * 权威 schema 与「改文件即生效」语义见 docs/mcp-integration-config.md；客户端设置 UI 不暴露
 * MCP（控制面收口，后续 mod 化走插件市场 / 设置贡献轴）。
 */
export interface McpServerConfig {
  /** 服务器唯一名；用于工具名前缀 `mcp__<name>__<tool>` 与 provider id（`mcp:<name>`）。 */
  name: string
  /** stdio 启动命令（可执行文件或解释器）。 */
  command: string
  /** 传给命令的参数。 */
  args: string[]
  /** 附加环境变量（与继承的安全默认环境合并）。 */
  env: Record<string, string>
  /** 工作目录；null=继承主进程 cwd。 */
  cwd: Nullable<string>
  /** 是否启用；false 时不连接、不注册其工具。 */
  enabled: boolean
  /**
   * 自动放行策略：true=该服务器全部工具免确认；string[]=仅列出的（未加前缀的原始）工具名免确认；
   * false/[]=全部工具每次调用走 ApprovalPort 确认。缺省 false。
   */
  autoApprove: boolean | string[]
}

/**
 * WS2 阶段 C 会话账本读路径开关（宪章 §14 WS2「影子双跑 diff 一致才切写」的读侧对照物）。
 *
 * - `off`：完全不碰账本读路径（零开销），只走现存快照。
 * - `verify`（**默认**）：读账本→重建投影→与现存快照逐字节对比，但**恒 serve 快照**，只把 drift 记账进
 *   遥测。生产先积累对比遥测，切 `authoritative` 由后续依据遥测决定。
 * - `authoritative`：一致时把账本声明为该次读的权威源（drift 仍自动回落快照）。渲染层负载切换属后续
 *   工作（本阶段 renderer 一行不动），此档只驱动装配器决策与遥测。
 */
export type SessionLedgerReadMode = 'off' | 'verify' | 'authoritative'

export interface SystemConfig {
  thinkingDepth: ThinkingDepth
  reasoningLanguage: ReasoningLanguagePreference
  autoTranslateThinking: boolean
  defaultEditor: SystemDefaultEditorId
  /** WS2 阶段 C 会话账本读路径开关（默认 `verify`，见 {@link SessionLedgerReadMode}）。 */
  sessionLedgerRead: SessionLedgerReadMode
  teamModelMatrix: TeamModelMatrix
  disabledToolNames: string[]
  projectDiscovery: SystemProjectDiscoveryConfig
  git: SystemGitConfig
  prompt: SystemPromptConfig
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  openRouter: OpenRouterRoutingConfig
  knowledgeEmbedding: KnowledgeEmbeddingConfig
  contextSummarizer: ContextSummarizerConfig
  auxiliaryModels: AuxiliaryModelConfigs
  browser: SystemBrowserConfig
  appResourcePlugins: SystemAppResourcePluginConfig
  realtimeAudio: SystemRealtimeAudioConfig
  memory: SystemMemoryConfig
  proactiveCompanion: SystemProactiveCompanionConfig
  advancedRuntime: SystemAdvancedRuntimeConfig
  /** 外部 MCP 工具服务器接入声明（数据根 config 文件驱动；缺省空）。 */
  mcpServers: McpServerConfig[]
}

export interface RendererPreferences {
  locale: AppLocale
  debugFeaturesEnabled: boolean
  showTranslationKeys: boolean
  primaryColor: string
}

export interface BrowserSiteContext {
  url: string
  workspaceRoot: string
}

/** 每回合浏览器上下文快照里的 pending 阻塞事件计数。 */
export interface BrowserTurnContextPendingEvents {
  dialog: number
  download: number
  permission: number
}

/**
 * 每回合浏览器上下文快照。
 *
 * 只允许来自主进程事件驱动的缓存态（session URL/标题/导航错误/pending 事件/诊断计数），
 * 严禁做 CDP 往返或页面脚本求值——该快照挂在消息发送路径上，不能引入可感知延迟。
 */
export interface BrowserTurnContextSnapshot {
  url: Nullable<string>
  title: Nullable<string>
  loadState: 'loaded' | 'error' | 'unknown'
  lastNavigationError: Nullable<{
    url: string
    errorCode: number
    errorDescription: string
  }>
  /** 受控页面当前是否展示在 UI 中。 */
  visible: boolean
  /** 模型显式设置的 CSS viewport。 */
  viewport: Nullable<BrowserViewportOptions>
  pendingEvents: BrowserTurnContextPendingEvents
  /** 最近窗口期内的 console/page error 级诊断条数。 */
  recentErrorCount: number
  capturedAt: number
}

export type BrowserUserActivityKind =
  | 'click'
  | 'keyboard'
  | 'scroll'
  | 'input'
  | 'navigation'
  | 'dialog'
  | 'download'
  | 'permission'
  | 'focus'
  | 'unknown'

export interface BrowserUserActivityItem {
  kind: BrowserUserActivityKind
  url: Nullable<string>
  occurredAt: number
  detail?: LooseOptional<string>
}

export interface BrowserUserActivitySummary {
  startedAt: number
  endedAt: number
  itemCount: number
  items: BrowserUserActivityItem[]
  text: string
}

export interface BrowserUserActivityEvent {
  sessionId: string
  kind: BrowserUserActivityKind
  url?: LooseOptional<string>
  occurredAt?: LooseOptional<number>
  detail?: LooseOptional<string>
}

export interface BrowserNavigationHistoryEntry {
  url: string
  title?: LooseOptional<string>
  pageState?: LooseOptional<string>
}

export interface BrowserNavigationHistoryRestore {
  entries: BrowserNavigationHistoryEntry[]
  index?: number
}

export type BrowserWorkspaceArtifactKind =
  | 'page'
  | 'recipe'
  | 'extract'
  | 'note'
  | 'run'
  | 'download'
export type BrowserWorkspaceArtifactFormat = 'json' | 'text' | 'markdown' | 'html'

export interface BrowserWorkspaceManifest {
  version: 1
  siteUrl: string
  siteOrigin: Nullable<string>
  workspaceRoot: string
  directories: Record<BrowserWorkspaceArtifactKind, string>
  createdAt: number
  lastActivatedAt: number
}

export interface BrowserWorkspaceArtifactRecord {
  kind: BrowserWorkspaceArtifactKind
  format: BrowserWorkspaceArtifactFormat
  path: string
  relativePath: string
  bytes: number
  savedAt: number
}

export interface BrowserWorkspaceArtifactListItem {
  kind: BrowserWorkspaceArtifactKind
  type: 'file' | 'directory'
  path: string
  relativePath: string
  name: string
}

export interface BrowserWorkspaceArtifactsOverview {
  browserContext: BrowserSiteContext
  manifest: BrowserWorkspaceManifest
  artifacts: BrowserWorkspaceArtifactListItem[]
}

export type BrowserUserScriptRunAt = 'document-start' | 'document-end' | 'document-idle'
export type BrowserUserScriptWorld = 'isolated' | 'main'
export type BrowserUserScriptSource = 'agent' | 'user' | 'user-import'
export type BrowserUserScriptRunStatus = 'success' | 'error' | 'unsupported'

/** 某个脚本最近一次自动注入或手动运行结果。 */
export interface BrowserUserScriptLastRun {
  status: BrowserUserScriptRunStatus
  url: string
  documentId: string
  scriptRevision: number
  startedAt: number
  finishedAt: number
  error?: LooseOptional<string>
}

/** 浏览器会话全局用户脚本索引中保存的持久脚本元数据。 */
export interface BrowserUserScriptRecord {
  id: string
  name: string
  description?: LooseOptional<string>
  version: string
  /** 宿主维护的执行修订号，用于 document + revision 幂等注入。 */
  revision: number
  /** 注入顺序，数字越小越先执行。 */
  position: number
  match: string[]
  excludeMatch?: LooseOptional<string[]>
  runAt: BrowserUserScriptRunAt
  world: BrowserUserScriptWorld
  enabled: boolean
  source: BrowserUserScriptSource
  relativePath: string
  createdAt: number
  updatedAt: number
  lastRun?: LooseOptional<BrowserUserScriptLastRun>
}

export interface BrowserUserScriptOverview {
  browserContext: BrowserSiteContext
  globalEnabled: boolean
  scripts: BrowserUserScriptRecord[]
  /** 使用宿主注入 matcher 针对 browserContext.url 计算，Renderer 不应重复实现匹配规则。 */
  matchedScriptIds: string[]
}

export interface BrowserUserScriptDraft {
  name: string
  code: string
  description?: LooseOptional<string>
  version?: LooseOptional<string>
  match: string[]
  excludeMatch?: LooseOptional<string[]>
  runAt?: LooseOptional<BrowserUserScriptRunAt>
  world?: LooseOptional<BrowserUserScriptWorld>
  enabled?: LooseOptional<boolean>
  source?: LooseOptional<BrowserUserScriptSource>
}

export interface BrowserUserScriptPatch {
  name?: LooseOptional<string>
  code?: LooseOptional<string>
  description?: LooseOptional<string>
  version?: LooseOptional<string>
  match?: LooseOptional<string[]>
  excludeMatch?: LooseOptional<string[]>
  runAt?: LooseOptional<BrowserUserScriptRunAt>
  world?: LooseOptional<BrowserUserScriptWorld>
}

export type BrowserUserScriptManageRequest =
  | { action: 'list' }
  | { action: 'read'; id: string }
  | { action: 'create'; script: BrowserUserScriptDraft }
  | { action: 'update'; id: string; patch: BrowserUserScriptPatch }
  | { action: 'set_enabled'; id: string; enabled: boolean }
  | { action: 'set_global_enabled'; enabled: boolean }
  | { action: 'move'; id: string; direction: 'up' | 'down' }
  | { action: 'delete'; id: string }
  | { action: 'run_now'; id: string }

export interface BrowserUserScriptMutationResult {
  overview: BrowserUserScriptOverview
  script?: LooseOptional<BrowserUserScriptRecord>
  code?: LooseOptional<string>
  run?: LooseOptional<BrowserUserScriptLastRun>
  /** 禁用脚本不会撤销已执行的页面副作用；需要刷新页面才能得到干净文档。 */
  refreshRequired?: LooseOptional<boolean>
}

export interface BrowserPageHeading {
  level: number
  text: string
}

export interface BrowserElementFrameHint {
  css: Nullable<string>
  name: Nullable<string>
  title: Nullable<string>
  url: Nullable<string>
}

export interface BrowserElementTargetHint {
  /** 来自最近一次页面 snapshot/inspection 的短引用，如 @e3。 */
  ref?: LooseOptional<string>
  css: Nullable<string>
  role: Nullable<string>
  text: Nullable<string>
  name: Nullable<string>
  frame?: LooseOptional<BrowserElementFrameHint>
  attributes: Record<string, string>
}

export interface BrowserPageLink {
  text: string
  href: string
  target: Nullable<BrowserElementTargetHint>
}

export type BrowserPageActionRole =
  | 'button'
  | 'submit'
  | 'link'
  | 'combobox'
  | 'option'
  | 'menuitem'

export interface BrowserPageAction {
  text: string
  role: BrowserPageActionRole
  target: Nullable<BrowserElementTargetHint>
}

export interface BrowserPageFormField {
  label: string
  type: string
  name: Nullable<string>
  placeholder: Nullable<string>
  required: boolean
  target: Nullable<BrowserElementTargetHint>
}

export type BrowserPageSnapshotSource = 'dom-inspection' | 'cdp-accessibility'

export interface BrowserPageSnapshot {
  mode: 'compact'
  source: BrowserPageSnapshotSource
  lines: string[]
  refCount: number
  truncated: boolean
}

export interface BrowserRecipeSkeletonLink {
  text: string
  href: string
  target: Nullable<BrowserElementTargetHint>
}

export type BrowserRecipeSkeletonStepKind =
  | 'review_page'
  | 'review_section'
  | 'click_action'
  | 'fill_field'
  | 'follow_link'
  | 'extract_links'
  | 'wait_for_selector'
  | 'scroll'
  | 'navigate'
  | 'extract_table'
  | 'extract_list'

export interface BrowserRecipeSkeletonStepInput {
  name: string
  label: string
  type: string
  required: boolean
}

export interface BrowserRecipeSkeletonStep {
  id: string
  kind: BrowserRecipeSkeletonStepKind
  title: string
  instruction: string
  heading?: string
  href?: string
  text?: string
  target?: LooseOptional<BrowserElementTargetHint>
  input?: BrowserRecipeSkeletonStepInput
  /** C2: 条件表达式，支持 {{inputName}} 占位符；运行时求値为空字符串时跳过此步骤 */
  condition?: string
  /** C2: 失败时最多重试次数（每次间隔 300ms），不填或 0 表示不重试 */
  retryCount?: number
  /** navigate 步骤的导航动作；默认 goto（需 href）。 */
  navigationAction?: BrowserPageNavigationAction
  /** scroll 步骤方向。 */
  direction?: BrowserPageScrollDirection
  /** scroll 步骤像素量。 */
  amount?: number
  /** scroll 步骤水平偏移。 */
  scrollX?: number
  /** scroll 步骤垂直偏移。 */
  scrollY?: number
  /** wait / extract 的显式 selector；可替代 target.css。 */
  selector?: string
  /** wait_for_selector 是否要求可见。 */
  visible?: boolean
  /** wait_for_selector 超时毫秒。 */
  timeoutMs?: number
  /** extract_table 最多行数。 */
  maxRows?: number
  /** extract_table 表格索引。 */
  tableIndex?: number
  /** extract_list 最多条目数。 */
  maxItems?: number
}

export interface BrowserRecipeSkeleton {
  version: 1
  url: string
  title: string
  summary: string
  sourceSnapshotPath: Nullable<string>
  sectionHeadings: string[]
  primaryLinks: BrowserRecipeSkeletonLink[]
  inputs: BrowserRecipeSkeletonStepInput[]
  suggestedSteps: BrowserRecipeSkeletonStep[]
  generatedAt: number
}

export interface BrowserRecipeSkeletonPreview {
  path: string
  url: string
  title: string
  summary: string
  inputs: BrowserRecipeSkeletonStepInput[]
  stepCount: number
  requiredInputNames: string[]
  optionalInputNames: string[]
  generatedAt: number
}

export interface BrowserInspectPageOptions {
  maxTextChars?: number
  includeHtml?: boolean
  maxHtmlChars?: number
  maxElements?: number
  ignoreSelectors?: string[]
  /** E1: 设置后在 did-finish-load 后额外等待网络空闲；单位毫秒，也可传 true 使用默认 500ms */
  waitForNetworkIdle?: number | true
}

export interface BrowserPageInspection {
  url: string
  title: string
  metaDescription: Nullable<string>
  text: string
  textTruncated: boolean
  html?: string
  htmlTruncated?: boolean
  headings: BrowserPageHeading[]
  links: BrowserPageLink[]
  actions: BrowserPageAction[]
  formFields: BrowserPageFormField[]
  snapshot?: BrowserPageSnapshot
  capturedAt: number
}

export interface BrowserScreenshotRegionOptions {
  /** CSS selector；与 x/y/width/height 二选一，优先 selector。 */
  selector?: string
  /** 页面 CSS 坐标（含 scroll）。 */
  x?: number
  y?: number
  width?: number
  height?: number
}

export interface BrowserCaptureScreenshotOptions {
  path?: string
  width?: number
  height?: number
  waitForNetworkIdle?: boolean | number
  waitForDomStable?: boolean | BrowserDomStabilityOptions
  fullPage?: boolean | BrowserScreenshotFullPageOptions
  /** 截取页面指定区域（selector 或 page-css 矩形）；与 fullPage 互斥，region 优先。 */
  region?: BrowserScreenshotRegionOptions
  includeModelImage?: boolean | BrowserScreenshotModelImageOptions
  annotateElements?: boolean | BrowserScreenshotElementLabelOptions
  compareWithPrevious?: boolean
}

export interface BrowserScreenshotFullPageOptions {
  enabled?: boolean
  maxWidth?: number
  maxHeight?: number
}

export interface BrowserDomStabilityOptions {
  stableFrames?: number
  sampleIntervalMs?: number
  maxWaitMs?: number
}

export interface BrowserPageStabilityResult {
  stable: boolean
  reason: 'stable' | 'timeout' | 'unavailable'
  durationMs: number
  frames: number
}

export interface BrowserScreenshotModelImageOptions {
  maxWidth?: number
  maxHeight?: number
  quality?: number
  highlightViewport?: boolean
}

export interface BrowserScreenshotElementLabelOptions {
  enabled?: boolean
  maxElements?: number
}

export interface BrowserScreenshotElementLabel {
  index: number
  tagName: string
  role: Nullable<string>
  text: Nullable<string>
  selector: Nullable<string>
  x: number
  y: number
  width: number
  height: number
}

export interface BrowserScreenshotElementLegendItem {
  index: number
  label: string
  role: Nullable<string>
  text: Nullable<string>
  selector: Nullable<string>
  description: string
  target: BrowserElementTargetHint
}

export interface BrowserLoginDetection {
  requiresLogin: boolean
  confidence: number
  reason: string
  signals: string[]
  passwordInputs: number
  usernameInputs: number
  loginButtons: number
  loginLinks: number
  forms: number
}

export interface BrowserScreenshotMetadata {
  viewportWidth: number
  viewportHeight: number
  scrollX: number
  scrollY: number
  documentWidth: number
  documentHeight: number
  deviceScaleFactor: number
  zoomFactor: number
  cursor: Nullable<{
    x: number
    y: number
    pressed: boolean
  }>
  elementLabels: BrowserScreenshotElementLabel[]
  elementLegend: BrowserScreenshotElementLegendItem[]
  stability: Nullable<BrowserPageStabilityResult>
  recentEvents: BrowserPageDiagnosticEntry[]
  login: BrowserLoginDetection
}

export interface BrowserScreenshotDiff {
  changed: boolean
  reason: 'first-capture' | 'changed' | 'unchanged'
  fingerprint: string
  previousFingerprint: Nullable<string>
  changedPixels?: number
  totalPixels?: number
  changedRatio?: number
}

export interface BrowserScreenshotModelImage {
  data: string
  mediaType: 'image/jpeg' | 'image/png'
  path?: string
  relativePath?: string
  width: number
  height: number
  bytes: number
  sourceWidth: number
  sourceHeight: number
  scale: number
  quality: number
  coordinateMap?: BrowserScreenshotModelCoordinateMap
}

export interface BrowserScreenshotRect {
  x: number
  y: number
  width: number
  height: number
}

export interface BrowserScreenshotCaptureRegion extends BrowserScreenshotRect {
  mode: 'viewport' | 'full-page' | 'region'
  coordinateSpace: 'page-css-px'
  documentWidth: number
  documentHeight: number
  viewport: BrowserScreenshotRect
  clipped: boolean
}

export interface BrowserScreenshotModelCoordinateMap {
  coordinateSpace: 'page-css-px'
  pageToImageScaleX: number
  pageToImageScaleY: number
  imageToPageScaleX: number
  imageToPageScaleY: number
  viewportRectInImage: BrowserScreenshotRect
  visibleViewport: BrowserScreenshotRect
}

export interface BrowserScreenshotArtifact {
  url: string
  path: string
  relativePath: string
  width: number
  height: number
  bytes: number
  capturedAt: number
  capture?: BrowserScreenshotCaptureRegion
  metadata?: BrowserScreenshotMetadata
  diff?: BrowserScreenshotDiff
  modelImage?: BrowserScreenshotModelImage
}

export type BrowserTargetActionKind =
  | 'click'
  | 'fill'
  | 'select'
  | 'clear'
  | 'select_all'
  | 'scroll_into_view'
  | 'focus'
  | 'hover'
  | 'check'
  | 'uncheck'

export type BrowserTargetActionValue = string | string[]

export interface BrowserTargetActionOptions {
  action: BrowserTargetActionKind
  target: BrowserElementTargetHint
  value?: BrowserTargetActionValue
  waitForNavigation?: boolean
}

export type BrowserObservedActionSource = 'action' | 'link' | 'form_field'
export type BrowserObservedActionKind = BrowserTargetActionKind | 'upload'

export interface BrowserObservedActionInput {
  action: 'target'
  targetAction: BrowserTargetActionKind
  target: BrowserElementTargetHint
  value?: BrowserTargetActionValue
}

export interface BrowserObservedUploadInput {
  target: BrowserElementTargetHint
  filePath: string
}

export interface BrowserObservedActionPreview {
  label: string
  target: string
  command: string
  requiresValue: boolean
  twoStep: boolean
}

export interface BrowserObservedTargetActionReplay {
  tool: 'browser_act'
  input: BrowserObservedActionInput
}

export interface BrowserObservedUploadReplay {
  tool: 'browser_upload_file'
  input: BrowserObservedUploadInput
}

export type BrowserObservedActionReplay =
  | BrowserObservedTargetActionReplay
  | BrowserObservedUploadReplay

export interface BrowserObservedActionCandidateBase {
  id: string
  actionId: string
  method: BrowserObservedActionKind
  description: string
  source: BrowserObservedActionSource
  score: number
  twoStep: boolean
  requiresValue: boolean
  arguments: string[]
  preview: BrowserObservedActionPreview
  target: BrowserElementTargetHint
}

export interface BrowserObservedTargetActionCandidate extends BrowserObservedActionCandidateBase {
  method: BrowserTargetActionKind
  replay: BrowserObservedTargetActionReplay
  actionInput: BrowserObservedActionInput
}

export interface BrowserObservedUploadCandidate extends BrowserObservedActionCandidateBase {
  method: 'upload'
  replay: BrowserObservedUploadReplay
}

export type BrowserObservedActionCandidate =
  | BrowserObservedTargetActionCandidate
  | BrowserObservedUploadCandidate

export interface BrowserObserveActionsResult {
  url: string
  title: string
  instruction: Nullable<string>
  candidates: BrowserObservedActionCandidate[]
  capturedAt: number
}

export interface BrowserTargetActionResult {
  action: BrowserTargetActionKind
  url: string
  matched: boolean
  selector: Nullable<string>
  text: Nullable<string>
  clickPoint?: LooseOptional<{ x: number; y: number }>
  clickMethod?: LooseOptional<'dom' | 'coordinate'>
  effect?: LooseOptional<BrowserTargetActionEffect>
  failureReason?: LooseOptional<'not-found' | 'not-interactable' | 'covered' | 'option-not-found'>
  blockedBy?: LooseOptional<string>
  selectedValues?: LooseOptional<string[]>
  availableOptions?: LooseOptional<Array<{ value: string; text: string; selected: boolean }>>
  capturedAt: number
}

export interface BrowserTargetActionEffectSnapshot {
  url: string
  title: string
  textHash: string
  textLength: number
}

export interface BrowserTargetActionTextDiff {
  changed: boolean
  additions: number
  removals: number
  unchanged: number
  truncated: boolean
}

export interface BrowserTargetActionEffect {
  observed: boolean
  urlChanged: boolean
  titleChanged: boolean
  textChanged: boolean
  textDiff?: LooseOptional<BrowserTargetActionTextDiff>
  before: BrowserTargetActionEffectSnapshot
  after: BrowserTargetActionEffectSnapshot
}

export type BrowserPageNavigationAction = 'back' | 'forward' | 'reload' | 'goto'

export interface BrowserPageNavigationOptions {
  action: BrowserPageNavigationAction
  url?: string
}

export interface BrowserPageNavigationResult {
  action: BrowserPageNavigationAction
  navigated: boolean
  url: string
  title: Nullable<string>
  canGoBack: boolean
  canGoForward: boolean
  capturedAt: number
}

export type BrowserPageScrollDirection = 'up' | 'down' | 'left' | 'right' | 'top' | 'bottom'

export interface BrowserPageScrollOptions {
  direction?: BrowserPageScrollDirection
  amount?: number
  x?: number
  y?: number
}

export interface BrowserPageScrollResult {
  url: string
  scrollX: number
  scrollY: number
  maxScrollX: number
  maxScrollY: number
  viewportWidth: number
  viewportHeight: number
  capturedAt: number
}

export interface BrowserElementQueryOptions {
  selector: string
  attributes?: string[]
  includeHtml?: boolean
  limit?: number
  maxTextChars?: number
  maxHtmlChars?: number
}

export interface BrowserQueriedElement {
  index: number
  tagName: string
  text: string
  textTruncated: boolean
  html?: string
  htmlTruncated?: boolean
  attributes: Record<string, string>
  href: Nullable<string>
  value: Nullable<string>
  checked: Nullable<boolean>
  visible: boolean
  target: Nullable<BrowserElementTargetHint>
}

export interface BrowserElementQueryResult {
  url: string
  selector: string
  selectorError: Nullable<string>
  count: number
  limit: number
  elements: BrowserQueriedElement[]
  capturedAt: number
}

export interface BrowserElementSelectionRect {
  x: number
  y: number
  width: number
  height: number
  centerX: number
  centerY: number
}

export interface BrowserElementSelectionSnapshot {
  id: string
  url: string
  title: string
  label: string
  tagName: string
  role: Nullable<string>
  text: string
  selector: Nullable<string>
  attributes: Record<string, string>
  rect: BrowserElementSelectionRect
  viewportWidth: number
  viewportHeight: number
  target: Nullable<BrowserElementTargetHint>
  capturedAt: number
}

export interface BrowserElementSelectionStep extends BrowserElementSelectionSnapshot {
  action: 'click' | 'select'
  sequence: number
}

export interface BrowserElementSelection extends BrowserElementSelectionSnapshot {
  interactionSteps?: BrowserElementSelectionStep[]
}

export type BrowserPendingEventKind = 'dialog' | 'download' | 'permission'

export interface BrowserPendingEventSummary {
  id: string
  kind: BrowserPendingEventKind
  createdAt: number
  details: Record<string, unknown>
}

export interface BrowserPendingEventsResult {
  pending: BrowserPendingEventSummary[]
  capturedAt: number
}

export interface BrowserHandleDialogOptions {
  eventId?: string
  accept: boolean
  promptText?: string
}

export interface BrowserHandleDialogResult {
  handled: boolean
  eventId: string
  accept: boolean
  promptText: string
}

export interface BrowserHandleDownloadOptions {
  eventId?: string
  action: 'accept' | 'cancel'
  savePath?: string
}

export interface BrowserHandleDownloadResult {
  handled: boolean
  eventId: string
  action: 'accept' | 'cancel'
  savePath: Nullable<string>
  state: Nullable<string>
}

export interface BrowserHandlePermissionOptions {
  eventId?: string
  grant: boolean
}

export interface BrowserHandlePermissionResult {
  handled: boolean
  eventId: string
  granted: boolean
}

export interface BrowserUploadFileOptions {
  target: BrowserElementTargetHint
  filePath: string
}

export interface BrowserUploadFileResult {
  matched: boolean
  selector: Nullable<string>
  files: string[]
  capturedAt: number
}

export interface BrowserFetchResourceOptions {
  url: string
  savePath: string
  referer?: string
}

export interface BrowserFetchResourceResult {
  url: string
  path: string
  relativePath: string
  mimeType: Nullable<string>
  bytes: number
  status: number
  capturedAt: number
}

export type BrowserMediaSourceKind = 'image' | 'video' | 'audio' | 'other'

export interface BrowserMediaSourceItem {
  kind: BrowserMediaSourceKind
  url: string
  fetchable: boolean
  tagName: Nullable<string>
  attribute: Nullable<string>
  alt: Nullable<string>
  width: Nullable<number>
  height: Nullable<number>
}

export interface BrowserListMediaSourcesOptions {
  limit?: number
  includeDataUrls?: boolean
  includeBlobUrls?: boolean
}

export interface BrowserListMediaSourcesResult {
  url: string
  items: BrowserMediaSourceItem[]
  truncated: boolean
  capturedAt: number
}

export type BrowserPageContentFormat = 'plain' | 'markdown' | 'html'

export interface BrowserExtractPageContentOptions {
  format?: BrowserPageContentFormat
  selector?: string
  maxChars?: number
  save?: boolean
  name?: string
}

export interface BrowserExtractPageContentResult {
  ok: boolean
  format: BrowserPageContentFormat
  selector: Nullable<string>
  content: string
  truncated: boolean
  url: string
  capturedAt: number
  savedPath?: string
  savedRelativePath?: string
}

export interface BrowserListPageResourcesOptions {
  limit?: number
  includeIframes?: boolean
}

export interface BrowserPageResourceLink {
  text: Nullable<string>
  href: string
}

export interface BrowserPageResourceIframe {
  src: Nullable<string>
  title: Nullable<string>
  sandbox: Nullable<string>
}

export interface BrowserPageResourceOrigins {
  pageOrigin: string
  sameOrigin: string[]
  crossOrigin: string[]
  totalUniqueOrigins: number
}

export interface BrowserListPageResourcesResult {
  url: string
  links: BrowserPageResourceLink[]
  iframes: BrowserPageResourceIframe[]
  resourceOrigins: BrowserPageResourceOrigins
  mediaCount: number
  truncated: boolean
  capturedAt: number
}

export interface BrowserExportPagePdfOptions {
  savePath?: string
  printBackground?: boolean
}

export interface BrowserExportPagePdfResult {
  url: string
  path: string
  relativePath: string
  bytes: number
  capturedAt: number
}

export type BrowserPageDiagnosticLevel = 'debug' | 'info' | 'warning' | 'error'
export type BrowserPageDiagnosticKind =
  | 'console'
  | 'page-error'
  | 'load-error'
  | 'render-process-gone'
  | 'download'
  | 'popup'
  | 'permission'
  | 'dialog'
  | 'network'
  | 'storage'

export interface BrowserPageDiagnosticEntry {
  kind: BrowserPageDiagnosticKind
  level: BrowserPageDiagnosticLevel
  message: string
  url: Nullable<string>
  line: Nullable<number>
  column: Nullable<number>
  code: Nullable<number>
  capturedAt: number
  details?: Record<string, unknown>
}

export interface BrowserPageDiagnosticsOptions {
  limit?: number
  clear?: boolean
}

export interface BrowserPageDiagnosticsSummary {
  total: number
  byLevel: Record<string, number>
  byKind: Record<string, number>
  byOrigin: Record<string, number>
  byStatus: Record<string, number>
  byResourceType: Record<string, number>
}

export interface BrowserPageDiagnostics {
  url: string
  title: Nullable<string>
  entries: BrowserPageDiagnosticEntry[]
  summary: BrowserPageDiagnosticsSummary
  capturedAt: number
}

export interface BrowserTypeTextOptions {
  text: string
}

export interface BrowserTypeTextResult {
  url: string
  textLength: number
  capturedAt: number
}

export type BrowserKeyModifier = 'shift' | 'control' | 'alt' | 'meta'

export interface BrowserPressKeyOptions {
  key: string
  modifiers?: BrowserKeyModifier[]
  repeat?: number
  waitForNavigation?: boolean
}

export interface BrowserPressKeyResult {
  url: string
  key: string
  repeat: number
  capturedAt: number
}

export type BrowserMouseButton = 'left' | 'middle' | 'right'

export interface BrowserMoveMouseOptions {
  x: number
  y: number
}

export interface BrowserMoveMouseResult {
  url: string
  x: number
  y: number
  capturedAt: number
}

export interface BrowserClickCoordinatesOptions {
  x: number
  y: number
  button?: BrowserMouseButton
  clickCount?: number
  waitForNavigation?: boolean
}

export interface BrowserClickCoordinatesResult {
  url: string
  x: number
  y: number
  button: BrowserMouseButton
  clickCount: number
  capturedAt: number
}

export interface BrowserDragCoordinatesOptions {
  startX: number
  startY: number
  endX: number
  endY: number
  steps?: number
}

export interface BrowserDragOptions {
  source: BrowserElementTargetHint
  target: BrowserElementTargetHint
  steps?: number
  waitForNavigation?: boolean
}

export interface BrowserDragEndpointResult {
  matched: boolean
  selector: Nullable<string>
  text: Nullable<string>
  point: Nullable<{ x: number; y: number }>
}

export type BrowserDragFailureReason = 'source-not-found' | 'target-not-found' | 'not-interactable'

export interface BrowserDragResult {
  url: string
  matched: boolean
  source: BrowserDragEndpointResult
  target: BrowserDragEndpointResult
  startX: Nullable<number>
  startY: Nullable<number>
  endX: Nullable<number>
  endY: Nullable<number>
  steps: number
  failureReason: Nullable<BrowserDragFailureReason>
  capturedAt: number
}

export interface BrowserWaitForSelectorOptions {
  selector: string
  state?: BrowserWaitForSelectorState
  visible?: boolean
  timeoutMs?: number
}

export type BrowserWaitForSelectorState = 'attached' | 'visible' | 'hidden' | 'detached'

export interface BrowserWaitForSelectorResult {
  url: string
  selector: string
  state: BrowserWaitForSelectorState
  matched: boolean
  visible: boolean
  count: number
  elapsedMs: number
  target: Nullable<BrowserElementTargetHint>
  capturedAt: number
}

export type BrowserPageWaitLoadState = 'domcontentloaded' | 'load' | 'networkidle'

export interface BrowserPageWaitOptions {
  durationMs?: number
  loadState?: BrowserPageWaitLoadState
  urlPattern?: string
  functionExpression?: string
  text?: string
  timeoutMs?: number
}

export interface BrowserPageWaitResult {
  url: string
  loadState: 'loading' | 'interactive' | 'complete'
  requestedLoadState: Nullable<BrowserPageWaitLoadState>
  urlPattern: Nullable<string>
  functionExpression: Nullable<string>
  functionResult: unknown
  text: Nullable<string>
  matched: boolean
  durationMs: number
  timeoutMs: number
  elapsedMs: number
  timedOut: boolean
  capturedAt: number
}

export interface BrowserViewportOptions {
  width: number
  height: number
}

export interface BrowserViewportResult {
  url: string
  width: number
  height: number
  capturedAt: number
}

export type BrowserPageZoomAction = 'in' | 'out' | 'reset' | 'set'

export interface BrowserPageZoomOptions {
  action: BrowserPageZoomAction
  zoomFactor?: number
  step?: number
}

export interface BrowserPageZoomResult {
  url: string
  zoomFactor: number
  previousZoomFactor: number
  capturedAt: number
}

export interface BrowserNetworkControlOptions {
  offline?: boolean
  extraHTTPHeaders?: Record<string, string>
  blockedURLPatterns?: string[]
  blockedResourceTypes?: string[]
  mockResponses?: BrowserNetworkMockResponse[]
}

export interface BrowserNetworkMockResponse {
  urlPattern: string
  status?: number
  contentType?: string
  body?: string
  headers?: Record<string, string>
}

export interface BrowserNetworkControlResult {
  url: string
  offline: boolean
  extraHTTPHeaders: Record<string, string>
  blockedURLPatterns: string[]
  blockedResourceTypes: string[]
  mockResponses: BrowserNetworkMockResponse[]
  capturedAt: number
}

export interface BrowserNetworkResponseBodyOptions {
  requestId: string
  maxChars?: number
}

export interface BrowserNetworkResponseBodyResult {
  url: string
  requestId: string
  body: string
  base64Encoded: boolean
  bodyLength: number
  returnedChars: number
  bodyTruncated: boolean
  capturedAt: number
}

export interface BrowserNetworkRequestDetailsOptions {
  requestId: string
  includeResponseBody?: boolean
  maxBodyChars?: number
}

export interface BrowserNetworkRequestSnapshot {
  method: string
  url: string
  headers: Record<string, string>
  postData?: string
  resourceType: string
  timestamp: Nullable<number>
  wallTime: Nullable<number>
}

export interface BrowserNetworkResponseSnapshot {
  status: number
  statusText: string
  headers: Record<string, string>
  mimeType: Nullable<string>
  protocol: Nullable<string>
  fromDiskCache: boolean
  fromServiceWorker: boolean
  encodedDataLength: Nullable<number>
  remoteIPAddress: Nullable<string>
  remotePort: Nullable<number>
  timing: Nullable<Record<string, unknown>>
}

export interface BrowserNetworkFailureSnapshot {
  errorText: string
  canceled: boolean
}

export interface BrowserNetworkRequestResponseBodySnapshot {
  body: string
  base64Encoded: boolean
  bodyLength: number
  returnedChars: number
  bodyTruncated: boolean
}

export interface BrowserNetworkRequestDetailsResult {
  url: string
  requestId: string
  request: BrowserNetworkRequestSnapshot
  response: Nullable<BrowserNetworkResponseSnapshot>
  failure: Nullable<BrowserNetworkFailureSnapshot>
  durationMs: Nullable<number>
  responseBody?: BrowserNetworkRequestResponseBodySnapshot
  capturedAt: number
}

export type BrowserColorScheme = 'light' | 'dark' | 'no-preference'

export type BrowserReducedMotion = 'reduce' | 'no-preference'

export interface BrowserGeolocationOptions {
  latitude: number
  longitude: number
  accuracy?: number
}

export interface BrowserGeolocationState {
  latitude: number
  longitude: number
  accuracy: number
}

/** 网络节流预设；数值与 DevTools「Network conditions」面板同源。 */
export type BrowserNetworkThrottlingPreset = 'none' | 'slow-3g' | 'fast-3g' | 'slow-4g' | 'fast-4g'

export interface BrowserEmulationOptions {
  colorScheme?: BrowserColorScheme
  reducedMotion?: BrowserReducedMotion
  timezoneId?: string
  locale?: string
  geolocation?: BrowserGeolocationOptions
  /** CPU 减速倍率（1 = 不减速，4 = 4 倍减速）。 */
  cpuThrottlingRate?: number
  /** 网络节流预设；none 恢复原速。与 configure_network 的 offline 互相独立。 */
  networkThrottling?: BrowserNetworkThrottlingPreset
}

export interface BrowserEmulationResult {
  url: string
  colorScheme: BrowserColorScheme
  reducedMotion: BrowserReducedMotion
  timezoneId: Nullable<string>
  locale: Nullable<string>
  geolocation: Nullable<BrowserGeolocationState>
  cpuThrottlingRate: number
  networkThrottling: BrowserNetworkThrottlingPreset
  capturedAt: number
}

export interface BrowserPerformanceTraceStartOptions {
  /** true（默认）：先跳 about:blank 再回跳原 URL，录制完整加载过程；false：从当前页面状态原地开录。 */
  reload?: boolean
  /** 录制这么久后自动停止并返回分析；null/0 表示保持录制直到显式 stop_trace。默认 5000ms。 */
  autoStopMs?: Nullable<number>
}

export interface BrowserPerformanceTraceStopResult {
  url: string
  /**
   * 每个 insight set 的顶层 Core Web Vitals 紧凑摘要（如 `NAVIGATION_0: LCP 258 ms, CLS 0.00`）。
   * 从完整 summary 抽出,保证即使 summary 被折叠也能第一眼看到关键指标。
   */
  keyMetrics: string
  /** DevTools trace 引擎生成的整体摘要（含 CWV 指标与可用 insight 清单）。 */
  summary: string
  /** 可传给 analyze_insight 的 insightSetId 列表。 */
  insightSetIds: string[]
  /** 原始 trace 落盘绝对路径（.json.gz，可直接拖进 DevTools Performance 面板）。 */
  rawTracePath: string
  rawTraceRelativePath: string
  durationMs: number
  capturedAt: number
}

export type BrowserPerformanceTraceStartResult =
  | {
      status: 'recording'
      url: string
      startedAt: number
      /** 给模型的操作提示：怎么停、能做什么。 */
      note: string
    }
  | ({ status: 'completed' } & BrowserPerformanceTraceStopResult)

export interface BrowserPerformanceInsightOptions {
  insightSetId: string
  insightName: string
}

export interface BrowserScreencastStartOptions {
  /** 帧最大宽度（默认 800，CDP 侧缩放）。 */
  maxWidth?: number
  /** 每 N 帧取 1 帧（默认 2）；越大文件越小。 */
  everyNthFrame?: number
}

export interface BrowserScreencastStartResult {
  url: string
  status: 'recording'
  startedAt: number
  note: string
}

export interface BrowserScreencastStopOptions {
  /** 产物名（默认按时间戳生成）。 */
  name?: string
}

export interface BrowserScreencastStopResult {
  url: string
  /** GIF 落盘绝对路径。 */
  path: string
  relativePath: string
  frameCount: number
  durationMs: number
  bytes: number
  /** 达到帧数上限被自动截断。 */
  frameLimitReached: boolean
  capturedAt: number
}

export interface BrowserHeapSnapshotOptions {
  /** 保存相对路径（工作区内）；缺省 artifacts/memory/heap-<ts>.heapsnapshot。 */
  path?: string
}

export interface BrowserHeapSnapshotResult {
  url: string
  path: string
  relativePath: string
  bytes: number
  capturedAt: number
}

export interface BrowserPerformanceInsightResult {
  insightSetId: string
  insightName: string
  output: string
  capturedAt: number
}

export interface BrowserPageStorageOptions {
  includeLocalStorage?: boolean
  includeSessionStorage?: boolean
  includeCookies?: boolean
  storageScope?: BrowserStorageScope
  cookieScope?: BrowserCookieScope
  limit?: number
  maxValueChars?: number
}

export type BrowserStorageScope = 'current-origin' | 'all-origins'

export type BrowserCookieScope = 'current-url' | 'all'

export interface BrowserStorageEntry {
  name: string
  value: string
  valueTruncated: boolean
  details?: Record<string, unknown>
}

export interface BrowserOriginStorage {
  origin: string
  localStorage?: BrowserStorageEntry[]
  sessionStorage?: BrowserStorageEntry[]
}

export interface BrowserPageStorageResult {
  url: string
  localStorage?: BrowserStorageEntry[]
  sessionStorage?: BrowserStorageEntry[]
  origins?: BrowserOriginStorage[]
  cookies?: BrowserStorageEntry[]
  capturedAt: number
}

export type BrowserEvaluateScriptMode = 'expression' | 'function-body'

export interface BrowserEvaluateScriptOptions {
  script: string
  mode?: BrowserEvaluateScriptMode
  timeoutMs?: number
  maxResultChars?: number
}

export interface BrowserEvaluateScriptResult {
  url: string
  ok: boolean
  mode: BrowserEvaluateScriptMode
  result: unknown
  resultText: string
  resultTruncated: boolean
  error: LooseOptional<{
    name: string
    message: string
    stack: Nullable<string>
  }>
  durationMs: number
  capturedAt: number
}

export interface BrowserPageWindowState {
  active: boolean
  visible: boolean
  driverKind: 'webview' | 'external'
  url: Nullable<string>
  title: Nullable<string>
  canGoBack: boolean
  canGoForward: boolean
  /** 模型显式设置的 CSS viewport；null 表示跟随浏览器工作区可用尺寸。 */
  viewport: Nullable<BrowserViewportOptions>
}

/**
 * 供宿主 UI 短时观察受控页面的轻量预览帧。
 *
 * 与 BrowserScreenshotArtifact 不同，这个帧只经 IPC 返回、不写入浏览器工作区。
 */
export interface BrowserPagePreviewFrame {
  dataUrl: string
  width: number
  height: number
  url: string
  title: Nullable<string>
  capturedAt: number
}

/** Agent 浏览器输入在画中画上的轻量指针事件；与 JPEG 帧分开发送。 */
export interface BrowserPagePreviewPointerEvent {
  x: number
  y: number
  xRatio: number
  yRatio: number
  action: 'move' | 'hover' | 'click' | 'drag'
  phase: 'move' | 'down' | 'up'
  button: Nullable<BrowserMouseButton>
  capturedAt: number
}

/** 画中画实时通道：页面合成帧与高频指针事件共用一个有序事件流。 */
export type BrowserPagePreviewStreamEvent =
  | { kind: 'frame'; frame: BrowserPagePreviewFrame }
  | { kind: 'pointer'; pointer: BrowserPagePreviewPointerEvent }

export interface BrowserPageTargetInfo {
  id: string
  type: 'page'
  url: string
  title: string
  active: boolean
}

export interface BrowserPageTargetsResult {
  driverKind: 'webview' | 'external'
  activeTargetId: Nullable<string>
  targets: BrowserPageTargetInfo[]
  capturedAt: number
}

export interface BrowserSwitchPageTargetOptions {
  targetId: string
}

export interface BrowserSwitchPageTargetResult {
  driverKind: 'webview' | 'external'
  activeTargetId: Nullable<string>
  target: BrowserPageTargetInfo
  targets: BrowserPageTargetInfo[]
  url: string
  title: Nullable<string>
  capturedAt: number
}

export type SystemCapabilityId =
  | 'workspace-roots'
  | 'open-path'
  | 'reveal-path'
  | 'open-application'
  | 'run-command'
  | 'shell-env-refresh'

export interface WorkspaceRootEntry {
  path: string
  active: boolean
  exists: boolean
  removable: boolean
  source: WorkspaceRootSource
}

export interface SystemIntegrationDescriptor {
  id: string
  label: string
  description: string
  capabilities: SystemCapabilityId[]
}

export interface SystemOverview {
  providers: SystemIntegrationDescriptor[]
  workspaceRoots: WorkspaceRootEntry[]
  activeWorkspaceRoot: Nullable<string>
  browserSiteContext: Nullable<BrowserSiteContext>
}

export interface SystemDefaultEditorOption {
  id: SystemDefaultEditorId
  label: string
  available: boolean
  applicationPath: Nullable<string>
  commandPath: Nullable<string>
  iconDataUrl: Nullable<string>
}

export interface SystemBrowserSiteChangedEvent {
  sessionId: string
  overview: SystemOverview
  navigationHistory?: LooseOptional<BrowserNavigationHistoryRestore>
}

/** 模型或主进程修改受控页面 viewport 后推送给可见浏览器工作区。 */
export interface SystemBrowserViewportChangedEvent {
  sessionId: string
  viewport: BrowserViewportOptions
  changedAt: number
}

export interface SystemWorkspaceRootsChangedEvent {
  sessionId: string
  overview: SystemOverview
}

export interface SystemWorkspaceFilesChangedEvent {
  kind: 'velaros.systemWorkspaceFilesChanged'
  source?: 'filesystem-watch' | 'file-change-transaction'
  rootPath: string
  paths: string[]
  sessionIds: string[]
  changedAt: number
}

export type SystemBackgroundTasksChangedKind = 'recorded' | 'terminated'

export interface SystemBackgroundTasksChangedEvent {
  kind: 'velaros.systemBackgroundTasksChanged'
  changeKind: SystemBackgroundTasksChangedKind
  sessionId: Nullable<string>
  taskIds: string[]
  changedAt: number
}

export interface SystemWindowScreenshotResult {
  dataUrl: string
  width: number
  height: number
  capturedAt: number
}

export interface SystemRelaunchAppRequest {
  reason?: LooseOptional<string>
}

export interface SystemSessionRequest {
  sessionId: string
}

export interface SystemBrowserPageRuntimeRequest extends SystemSessionRequest {
  browserScopeId?: LooseOptional<string>
}

export interface SystemBrowserWorkspaceArtifactsRequest extends SystemSessionRequest {
  kind?: BrowserWorkspaceArtifactKind
  limit?: number
}

export interface SystemBrowserUserScriptsRequest extends SystemSessionRequest {
  request: BrowserUserScriptManageRequest
}

export interface SystemBrowserWorkspaceFileRequest extends SystemSessionRequest {
  /** 当前站点工作区内的相对路径，或由 browser_files 返回的绝对路径。 */
  path: string
  /** Renderer 预览的字符上限；Host 仍会施加硬上限。 */
  maxChars?: number
}

export interface SystemBrowserRecipeSkeletonPreviewRequest extends SystemSessionRequest {
  path: string
}

export interface SystemBrowserSaveRecipeStepRequest extends SystemSessionRequest {
  selection: BrowserElementSelection
  stepKind?: BrowserRecipeSkeletonStepKind
  recipePath?: string
}

export interface SystemBrowserSaveRecipeStepResult {
  recipePath: string
  stepId: string
  stepCount: number
}

export interface SystemBrowserPagePresentationRequest extends SystemBrowserPageRuntimeRequest {
  webContentsId: number
  navigationHistory?: BrowserNavigationHistoryRestore
}

export interface SystemExternalBrowserPageLaunchRequest extends SystemBrowserPageRuntimeRequest {
  url?: string
  executablePath?: string
  userDataDir?: string
  profileDirectory?: string
  useRealKeychain?: boolean
  args?: string[]
  timeoutMs?: number
}

export interface SystemBrowserPageNavigationRequest
  extends SystemBrowserPageRuntimeRequest, BrowserPageNavigationOptions {}

export interface SystemBrowserViewportRequest
  extends SystemBrowserPageRuntimeRequest, BrowserViewportOptions {}

export interface SystemBrowserSiteRequest extends SystemSessionRequest {
  url: string
}

export interface SystemBrowserScreenshotRequest
  extends SystemBrowserPageRuntimeRequest, BrowserCaptureScreenshotOptions {}

/** 活动根切换语义：`project` 写入项目 roots。 */
export type SystemWorkspaceRootScope = 'project'

export interface SystemWorkspaceRootAddOptions {
  /** 默认添加后激活；恢复持久化 roots 时可关闭，避免抢占当前活动工作区。 */
  activate?: boolean
}

export interface SystemWorkspaceRootMutationRequest extends SystemSessionRequest {
  path: string
  scope?: SystemWorkspaceRootScope
  activate?: boolean
}

export interface SystemWorkspaceGitCommitRequest extends SystemSessionRequest {
  locale?: AppLocale
  message?: string
  paths?: string[]
}

export interface SystemWorkspaceGitCommitMessageRequest extends SystemSessionRequest {
  locale?: AppLocale
  paths?: string[]
}

export interface SystemWorkspaceGitDiffRequest
  extends SystemSessionRequest, WorkspaceGitDiffOptions {
  rootPath?: string
}

export interface SystemWorkspaceGitFileAtCommitRequest extends SystemSessionRequest {
  rootPath?: string
  commitSha: string
  path: string
}

export interface SystemWorkspaceGitSwitchBranchRequest extends SystemSessionRequest {
  branch: string
  create?: boolean
  startPoint?: string
  locale?: AppLocale
}

export interface SystemWorkspaceGitCreateBranchRequest extends SystemSessionRequest {
  branch: string
}

export interface SystemWorkspaceGitInitializeRepositoryRequest extends SystemSessionRequest {}

export interface SystemWorkspaceGitLogRequest
  extends SystemSessionRequest, WorkspaceGitLogOptions {}

export interface SystemWorkspaceGitFileActionRequest extends SystemSessionRequest {
  action: WorkspaceGitFileAction
  path: string
}

export interface WorkspaceGitRemoteActionOptions {
  githubToken?: string
  privateKeyPath?: string
  sshKeyPath?: string
}

export interface SystemWorkspaceGitActionRequest extends SystemSessionRequest {
  action: WorkspaceGitRemoteAction
  githubToken?: string
  privateKeyPath?: string
  sshKeyPath?: string
}

/** 在指定绝对路径（如开发工作台 worktree）下读取 Git 摘要。 */
export interface SystemWorkspaceGitSummaryAtPathRequest extends SystemSessionRequest {
  rootPath: string
}

export interface SystemWorkspaceGitSummary {
  rootPath: Nullable<string>
  repository: boolean
  checkedAt: number
  status: Nullable<WorkspaceGitStatusResult>
  branches: WorkspaceGitBranch[]
  lineStats: WorkspaceGitLineStats
}

/** 当前会话内所有已注册 user root 的 Git 摘要列表。 */
export interface SystemWorkspaceGitSummariesResult {
  summaries: SystemWorkspaceGitSummary[]
  /** 当前活跃 user root 的摘要，从 summaries 中派生，不存在则为 null。 */
  activeSummary: Nullable<SystemWorkspaceGitSummary>
}

/** 顶栏 +/- 等轻量展示：只统计 lineStats，不拉完整 status / branches。 */
export interface SystemWorkspaceGitLineStatsSnapshot {
  rootPath: Nullable<string>
  repository: boolean
  checkedAt: number
  lineStats: WorkspaceGitLineStats
  branch: Nullable<string>
}

export interface SystemWorkspaceGitCommitResult {
  rootPath: string
  commit: WorkspaceGitCommitResult
  summary: SystemWorkspaceGitSummary
}

export interface SystemWorkspaceGitCommitMessageResult {
  rootPath: string
  message: Nullable<string>
}

export interface SystemWorkspaceGitDiffResult extends WorkspaceGitDiffResult {
  rootPath: string
}

export interface SystemWorkspaceGitFileAtCommitResult {
  rootPath: string
  content: string
}

export interface SystemWorkspaceGitSwitchBranchResult {
  rootPath: string
  previousBranch: Nullable<string>
  branch: string
  autoCommit: Nullable<WorkspaceGitCommitResult>
  restoredAutoCommit: Nullable<WorkspaceGitRestoreResult>
  summary: SystemWorkspaceGitSummary
}

export interface SystemWorkspaceGitCreateBranchResult {
  rootPath: string
  currentBranch: Nullable<string>
  branch: string
  summary: SystemWorkspaceGitSummary
}

export interface SystemWorkspaceGitInitializeRepositoryResult {
  rootPath: string
  summary: SystemWorkspaceGitSummary
}

export interface SystemWorkspaceGitLogResult {
  rootPath: string
  checkedAt: number
  commits: WorkspaceGitLogEntry[]
}

export interface SystemWorkspaceGitFileActionResult {
  rootPath: string
  fileAction: WorkspaceGitFileActionResult
  summary: SystemWorkspaceGitSummary
}

export interface SystemWorkspaceGitActionResult {
  rootPath: string
  action: WorkspaceGitRemoteActionResult
  summary: SystemWorkspaceGitSummary
}

export interface SystemPathActionRequest extends SystemSessionRequest {
  path: string
  editor?: SystemDefaultEditorId
}

export interface SystemLocalAttachmentFileRequest extends SystemSessionRequest {
  path: string
  name?: string
  mediaType?: string
  expectedSize?: number
  expectedLastModified?: number
}

export interface SystemLocalAttachmentFileResult {
  path: string
  name: string
  mediaType: string
  size: number
  lastModified: number
  data: Uint8Array
}

export interface SystemLocalAttachmentFileWriteRequest extends SystemSessionRequest {
  path: string
  content: string
  expectedSize?: number
  expectedLastModified?: number
}

export interface SystemLocalAttachmentFileWriteResult {
  path: string
  size: number
  lastModified: number
}

export interface SystemOpenPathOptions {
  editor?: SystemDefaultEditorId
}

export interface SystemFileChangeRequest extends SystemSessionRequest {
  changeId: string
  path?: string
}

export interface SystemOpenPathResult {
  path: string
  opened: boolean
  editor?: SystemDefaultEditorId
  application?: LooseOptional<string>
}

export interface SystemRevealPathResult {
  path: string
  revealed: boolean
}

export interface SystemFileChangePreviewResult {
  changeId: string
  rootPath?: string
  path: string
  created: boolean
  /** true 表示该事务应用后删除了这个路径；持久化补偿回放需要区分删除与写成空文件。 */
  deleted?: boolean
  rolledBack: boolean
  /**
   * false 表示该 diff 快照只用于展示，不能通过实时事务或持久化补偿事务回退/恢复。
   */
  revertAvailable?: boolean
  beforeContent: string
  afterContent: string
}

export interface SystemRollbackFileChangeResult {
  changeId: string
  path: string
  rolledBack: boolean
  alreadyRolledBack: boolean
}

export interface SystemRestoreFileChangeResult {
  changeId: string
  path: string
  rolledBack: boolean
  alreadyRestored: boolean
}

/**
 * 工作区检查点引用：随会话检查点一起持久化，把「对话线性回退」与「工作区文件还原」对齐。
 *
 * - `git`：git 影子快照提交 id（`refs/velaros/checkpoints/*` 私有 ref 可达，
 *   捕获/还原全程不触碰用户分支、HEAD、index、stash）。
 * - `unsupported`：当前根不支持文件级快照（如非 git 根），检查点退化为仅对话回退。
 */
export type WorkspaceCheckpointRef = { kind: 'git'; commitId: string } | { kind: 'unsupported' }

/**
 * 多根工作区快照中单个 git 根的提交引用。
 *
 * `root` 为该 git 根的绝对路径；`commitId` 为 `refs/velaros/checkpoints/<session>/<checkpointId>`
 * 指向的影子提交。还原时据 `root` 原地把该仓库工作树切回 `commitId`。
 */
export interface WorkspaceRootCheckpoint {
  root: string
  commitId: string
}

/**
 * 一次工作区检查点：覆盖会话当时的**所有 git 根**（每根一个影子提交），实现「原地多根」
 * 线性回退。`roots` 为空数组表示当时没有任何可快照的 git 根（检查点退化为仅对话）。
 *
 * 不记录非 git 根（还原时直接跳过未记录的根）。底层仍是 GitShadowSnapshotEngine 的逐根私有 ref，
 * 绝不触碰用户分支/HEAD/index/stash。
 */
export interface WorkspaceCheckpointSnapshot {
  roots: WorkspaceRootCheckpoint[]
}

export type WorkspaceCheckpointFileDiffStatus = 'added' | 'deleted' | 'modified'

export interface WorkspaceCheckpointFileDiff {
  /** 该 diff 所属的 git 根绝对路径。 */
  root: string
  /** 相对该 root 的文件路径。 */
  path: string
  patch: string
  additions: number
  deletions: number
  status: WorkspaceCheckpointFileDiffStatus
  binary: boolean
}

export interface WorkspaceCheckpointDiffFailure {
  root: string
  fromCommitId: string
  toCommitId: string
  error: string
}

export interface SystemCaptureWorkspaceCheckpointRequest extends SystemSessionRequest {
  checkpointId: string
  label?: string
  /** 可选 workspace context 根；存在时检查点捕获只覆盖这个根。 */
  rootPath?: LooseOptional<string>
}

export interface SystemCaptureWorkspaceCheckpointResult {
  checkpointId: string
  snapshot: WorkspaceCheckpointSnapshot
  /** 是否捕获到至少一个 git 根（snapshot.roots 非空）。 */
  supported: boolean
}

export interface SystemRestoreWorkspaceCheckpointRequest extends SystemSessionRequest {
  snapshot: WorkspaceCheckpointSnapshot
}

export interface SystemRestoreWorkspaceCheckpointResult {
  restored: boolean
  /** 实际成功还原的 git 根数量。 */
  restoredRoots: number
  /** 还原失败的根；非空时工作区可能处于部分还原状态，调用方应明确提示用户。 */
  failedRoots?: WorkspaceCheckpointRestoreFailure[]
}

export interface WorkspaceCheckpointRestoreFailure {
  root: string
  commitId: string
  error: string
}

export interface SystemDeleteWorkspaceCheckpointRequest extends SystemSessionRequest {
  checkpointId: string
  snapshot: WorkspaceCheckpointSnapshot
}

export interface SystemDiffWorkspaceCheckpointRequest extends SystemSessionRequest {
  before: WorkspaceCheckpointSnapshot
  after: WorkspaceCheckpointSnapshot
}

export interface SystemDiffWorkspaceCheckpointResult {
  changes: WorkspaceCheckpointFileDiff[]
  failedRoots: WorkspaceCheckpointDiffFailure[]
}

export interface SystemOpenApplicationOptions {
  args?: string[]
  targetPath?: string
}

export interface SystemOpenApplicationResult {
  application: string
  args: string[]
  targetPath?: string
  opened: boolean
}

export interface SystemRunCommandOptions {
  cwd?: string
  timeoutMs?: number
  background?: boolean
  maxOutputChars?: number
  sessionId?: string
}

export type SystemCommandResult = WorkspaceCommandResult
export type SystemCommandScope = 'system' | 'workspace'
export type SystemCommandRunStatus = 'running' | 'passed' | 'failed' | 'timed-out'
export type SystemBackgroundTaskStatus = 'running' | 'exited' | 'unknown'
export type SystemOpenPortProtocol = 'tcp'
export type SystemMetricLevel = 'normal' | 'warn' | 'high' | 'unknown'
export type SystemRecentLogSource = 'background-task' | 'command-run' | 'application'
export type SystemRecentLogLevel = 'info' | 'warn' | 'error' | 'unknown'

export interface SystemProcessInfo {
  pid: number
  ppid: number
  name: string
  command: string
  cwd: Nullable<string>
  startTime: Nullable<string>
  user: string
  cpuPercent: number
  memoryBytes: number
  status: string
}

export interface SystemProcessQueryOptions {
  limit?: number
  pid?: number
  pids?: number[]
  name?: string
  commandContains?: string
  user?: string
  onlyCurrentUser?: boolean
  minCpuPercent?: number
  minMemoryBytes?: number
  includeCwd?: boolean
}

export interface SystemOpenPortInfo {
  port: number
  protocol: SystemOpenPortProtocol
  pid: Nullable<number>
  processName: Nullable<string>
  command: Nullable<string>
  address: string
  state: Nullable<string>
  cwd: Nullable<string>
}

export interface SystemOpenPortQueryOptions {
  limit?: number
  pid?: number
  processName?: string
  port?: number
  ports?: number[]
  rangeStart?: number
  rangeEnd?: number
  includeCwd?: boolean
}

export interface SystemMetricsSnapshot {
  sampledAt: number
  cpuUsagePercent: Nullable<number>
  cpuCoreCount: number
  memoryUsedBytes: number
  memoryTotalBytes: number
  memoryUsagePercent: number
  swapUsedBytes: Nullable<number>
  swapTotalBytes: Nullable<number>
  swapUsagePercent: Nullable<number>
  diskUsedBytes: Nullable<number>
  diskTotalBytes: Nullable<number>
  diskUsagePercent: Nullable<number>
  loadAverage: {
    oneMinute: number
    fiveMinutes: number
    fifteenMinutes: number
  }
  levels: {
    cpu: SystemMetricLevel
    memory: SystemMetricLevel
    swap: SystemMetricLevel
    disk: SystemMetricLevel
    load: SystemMetricLevel
  }
  topProcesses: SystemProcessInfo[]
}

export interface SystemProjectDiscoveryOptions {
  rootPaths?: string[]
  maxDepth?: number
  limit?: number
  excludeNames?: string[]
  refresh?: boolean
}

export interface SystemProjectRescanResult {
  refreshedAt: number
  projectCount: number
  roots: string[]
  maxDepth: number
}

export interface SystemDiscoveredProject {
  path: string
  name: string
  /** 框架和语言提示，例如 ['react', 'typescript']。 */
  projectKinds: string[]
  /** @deprecated 现在始终为空；请使用 projectKinds 和项目信息里的框架字段。 */
  markers: never[]
  packageManager: Nullable<string>
  packageName?: string
  /** package.json 中可用的脚本名称。 */
  scripts: string[]
  hasGit: boolean
  repoRoot: Nullable<string>
  lastModifiedAt: Nullable<number>
  confidence: number
}

export interface SystemRecentProjectEntry extends SystemDiscoveredProject {
  score: number
  lastActiveAt: Nullable<number>
  evidence: string[]
  runningTaskCount: number
  hasUncommittedChanges: boolean
  gitBranch: Nullable<string>
}

export interface SystemActiveProjectInference {
  project: Nullable<SystemRecentProjectEntry>
  confidence: number
  evidence: string[]
  alternatives: SystemRecentProjectEntry[]
}

export interface SystemProjectContextOptions {
  path?: string
}

export interface SystemProjectContextSummary {
  project: SystemDiscoveredProject
  gitStatus: Nullable<WorkspaceGitStatusResult>
  changedFiles: WorkspaceGitFileStatusEntry[]
  runningTasks: SystemBackgroundTaskRecord[]
  openPorts: SystemOpenPortInfo[]
  recentCommandRuns: SystemCommandRunRecord[]
  recentFailedCommandRuns: SystemCommandRunRecord[]
  suggestedNextStep: Nullable<string>
}

export interface SystemRecentLogQueryOptions {
  limit?: number
  sources?: SystemRecentLogSource[]
  projectPath?: string
  taskId?: string
  runId?: string
  onlyErrors?: boolean
}

export interface SystemRecentLogEntry {
  id: string
  source: SystemRecentLogSource
  level: SystemRecentLogLevel
  occurredAt: number
  summary: string
  excerpt: string
  cwd: Nullable<string>
  projectPath: Nullable<string>
  pid: Nullable<number>
  taskId: Nullable<string>
  runId: Nullable<string>
  logPath: Nullable<string>
}

export interface SystemProcessProjectAssociationOptions extends SystemProjectDiscoveryOptions {
  pid?: number
  name?: string
  commandContains?: string
  onlyCurrentUser?: boolean
  includeUnmatched?: boolean
}

export interface SystemProcessProjectAssociation {
  process: SystemProcessInfo
  project: Nullable<SystemDiscoveredProject>
  confidence: number
  evidence: string[]
  ports: SystemOpenPortInfo[]
}

export interface SystemDevEnvironmentSummaryOptions extends SystemProjectDiscoveryOptions {
  logLimit?: number
  processLimit?: number
  portLimit?: number
}

export interface SystemDevEnvironmentSummary {
  generatedAt: number
  headline: string
  activeProject: SystemActiveProjectInference
  projectContext: Nullable<SystemProjectContextSummary>
  systemMetrics: SystemMetricsSnapshot
  relatedProcesses: SystemProcessProjectAssociation[]
  runningTasks: SystemBackgroundTaskRecord[]
  openPorts: SystemOpenPortInfo[]
  recentLogs: SystemRecentLogEntry[]
  risks: string[]
  suggestedNextStep: Nullable<string>
}

export interface SystemDevRuntimeDiagnosisOptions extends SystemProjectDiscoveryOptions {
  path?: string
  port?: number
  pid?: number
}

export interface SystemDevRuntimeDiagnosis {
  diagnosedAt: number
  target: {
    projectPath: Nullable<string>
    pid: Nullable<number>
    port: Nullable<number>
  }
  activeProject: SystemActiveProjectInference
  projectContext: Nullable<SystemProjectContextSummary>
  relatedProcesses: SystemProcessProjectAssociation[]
  runningTasks: SystemBackgroundTaskRecord[]
  openPorts: SystemOpenPortInfo[]
  recentLogs: SystemRecentLogEntry[]
  systemMetrics: SystemMetricsSnapshot
  risks: string[]
  suggestedNextStep: Nullable<string>
}

export interface SystemCommandRunRecord {
  id: string
  sessionId: Nullable<string>
  scope: SystemCommandScope
  command: string
  cwd: string
  startedAt: number
  finishedAt: Nullable<number>
  durationMs: Nullable<number>
  exitCode: Nullable<number>
  signal: Nullable<string>
  timedOut: boolean
  success: boolean
  background: boolean
  pid: Nullable<number>
  logPath: Nullable<string>
  stdoutPreview: string
  stderrPreview: string
  truncated: boolean
  status: SystemCommandRunStatus
  verification: WorkspaceVerificationSummary
}

export interface SystemCommandRunQueryOptions {
  limit?: number
  sessionId?: string
  scope?: SystemCommandScope
  onlyFailed?: boolean
  background?: boolean
}

export interface SystemBackgroundTaskRecord {
  id: string
  runId: string
  sessionId: Nullable<string>
  scope: SystemCommandScope
  command: string
  cwd: string
  pid: number
  logPath: Nullable<string>
  ports: number[]
  reason: Nullable<string>
  terminateCommand: Nullable<string>
  forceTerminateCommand: Nullable<string>
  fallbackTerminateCommand: Nullable<string>
  requested: boolean
  autoStarted: boolean
  startedAt: number
  updatedAt: number
  status: SystemBackgroundTaskStatus
  recentOutput: Nullable<string>
}

export interface SystemBackgroundTaskQueryOptions {
  limit?: number
  sessionId?: string
  sessionIds?: string[]
  onlyRunning?: boolean
}

export interface SystemBackgroundTaskTerminateRequest {
  taskId: string
  sessionId?: string
  force?: boolean
}

export interface SystemBackgroundTaskTerminateResult {
  taskId: string
  sessionId: Nullable<string>
  pid: number
  signal: 'SIGTERM' | 'SIGKILL'
  statusBefore: SystemBackgroundTaskStatus
  statusAfter: SystemBackgroundTaskStatus
  terminated: boolean
  message: string
}

export interface SystemSessionBackgroundTasksTerminateRequest {
  sessionId: string
  force?: boolean
}

export interface SystemSessionBackgroundTasksTerminateResult {
  sessionId: string
  requestedCount: number
  terminatedCount: number
  results: SystemBackgroundTaskTerminateResult[]
}

export interface SystemShellEnvironmentRefreshResult {
  shell: string
  variableCount: number
  refreshedAt: number
}

export interface SystemEnvironmentCommandAvailability {
  name: string
  available: boolean
  path: Nullable<string>
}

export interface SystemEnvironmentInspection {
  os: {
    platform: NodeJS.Platform
    arch: string
    release: string
    homeDir: string
  }
  shell: {
    path: string
    variableCount: number
    pathEntries: string[]
  }
  workspace: {
    systemWorkspaceRoot: Nullable<string>
    activeRoot: Nullable<string>
    configuredRoots: WorkspaceRootEntry[]
    activeConfiguredRoot: Nullable<string>
  }
  commands: SystemEnvironmentCommandAvailability[]
}

export type SystemGlobalSearchMode = 'paths' | 'content'
export type SystemGlobalSearchPathMatchMode = WorkspacePathMatchMode

export interface SystemGlobalSearchOptions {
  query: string
  mode?: SystemGlobalSearchMode
  rootPath?: string
  limit?: number
  maxDepth?: number
  entryTypes?: Array<WorkspaceFileEntry['type']>
  pathMatchMode?: SystemGlobalSearchPathMatchMode
  extensions?: string[]
  caseSensitive?: boolean
  regex?: boolean
  maxResultsPerFile?: number
  includeHidden?: boolean
  unrestricted?: boolean
}

export interface SystemGlobalSearchResult {
  mode: SystemGlobalSearchMode
  rootPath: string
  count: number
  truncated: boolean
  entries?: WorkspaceFileEntry[]
  matches?: WorkspaceSearchMatch[]
}
