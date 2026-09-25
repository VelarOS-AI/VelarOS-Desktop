import type { SerializedError } from '@velaros-ai/core/error'

import type { ContextUsageEstimate } from './contextUsage'

import type {
  DebugModelMessage,
  StreamAssistantGeneratedFilePayload,
  StreamAssistantRawPayload,
  StreamToolResultEffects,
  StreamToolResultModelImage,
  StreamTurnContextPayload,
  StreamWorkerThreadPayload,
  ToolResultModelContentPart,
} from './agent'
import type { StreamStatePayload } from './chatRuntime'
import type {
  ChatContextEvidenceRecord,
  ChatContextUsageAccountingConfidence,
  ChatContextUsageAccountingSource,
} from './chatRuntime'
import type {
  ExecutionEventRecord,
  ExecutionPlanView,
  ExecutionStatus,
  ExecutionTaskExecutionAdvice,
  ExecutionTaskRecord,
} from './execution'
import type { AgentRoleId, AppLocale } from './system'
import type { CapabilityScopeId, ToolCategoryId } from './tool'

export * from './agent'
export * from './chatRuntime'
export * from './contextUsage'
export * from './execution'
export * from './runProfile'
export * from './subAgentTask'
export * from './system'
export * from './team'
export * from './tool'

// ─── 消息内容块 ───────────────────────────────────────────────────────────────

export interface TextBlock {
  type: 'text'
  text: string
  tone?: 'default' | 'error'
  /** 运行消息里的正文段身份（`conversation:${runId}:${turnId}` 或固定提示的 id）；旧消息没有。 */
  segmentId?: string
  /** 所属模型回合；脚本卡按它找到本回合的说明文字。 */
  turnId?: string
  /** 尚未被协议接纳的预览；运行收尾与重启恢复时清掉。 */
  preview?: boolean
}

/** 一次脚本执行里落定的能力调用。 */
export interface ScriptExecutionCall {
  /** 模块 id，如 `velaros:shell`。 */
  module: string
  operation: string
  status: 'pending' | 'succeeded' | 'failed' | 'cancelled'
  effect: 'none' | 'committed' | 'partial' | 'unknown'
  /** 有界参数原文（JSON 文本）。 */
  input: string
  /** 有界返回值或错误原文（JSON 文本）。 */
  output: string
  inputTruncated: boolean
  outputTruncated: boolean
}

/** 一次 ScriptAct 脚本执行：模型一轮里的一个 execute 声明；标题与模块在展示时推出。 */
export interface ScriptExecutionBlock {
  type: 'script-execution'
  /** 稳定身份，同一张卡的更新原位替换。 */
  id: string
  /** 哪种程序声明：execute 这一轮执行一次，observe 登记持续观察；升级前存下的块没有，按 execute 读。 */
  kind?: 'execute' | 'observe'
  turnId: string
  status: 'writing' | 'running' | 'succeeded' | 'failed' | 'cancelled'
  source: string
  sourceTruncated: boolean
  calls: ScriptExecutionCall[]
  /** 脚本本身失败（导入、检查或运行错误）的原因。 */
  error: Nullable<string>
  /** 这次执行用了多少毫秒；还没有结果、或升级前存下的块没有时为空。 */
  durationMs?: Nullable<number>
}

/**
 * 交互卡的种类：choice 选项题、form 表单、input 一句话的提问、confirm 确认、danger 危险命令确认、
 * login 登录墙（用户登录完点继续）、capability 缺能力的申请。
 */
export type InteractionKind =
  'choice' | 'form' | 'input' | 'confirm' | 'danger' | 'login' | 'capability'

/** pending 等回答；answered 已回答或已批准；declined 跳过或拒绝；expired 运行结束前没答，不再有效。 */
export type InteractionStatus = 'pending' | 'answered' | 'declined' | 'expired'

export interface InteractionOption {
  id: string
  label: string
  description?: string
  recommended?: boolean
}

export interface InteractionField {
  id: string
  label: string
  kind: 'text' | 'number' | 'boolean' | 'choice'
  options?: InteractionOption[]
  multiple?: boolean
  required?: boolean
  placeholder?: string
}

/** 表单里一项的值：文字、数、真假，或选项 id（多选时是 id 列表）。 */
export type InteractionValue = string | number | boolean | string[]

/**
 * 用户给的回答：选项题是选中的 id 与另写的话，表单是各项的值，提问与能力申请是一段话，确认是批准；
 * 拒绝确认、跳过提问都是 declined，可以带理由。
 */
export interface InteractionAnswer {
  choices?: string[]
  text?: string
  values?: Record<string, InteractionValue>
  approved?: boolean
  declined?: boolean
  reason?: string
}

/**
 * 与用户的一次交互：模型的提问、表单、确认与能力申请，宿主的危险命令确认与登录墙。说明保留原文与换行；
 * 回答后原位写上回答，运行收尾时没答的标成失效。
 */
export interface InteractionBlock {
  type: 'interaction'
  /** 请求身份，同一张卡的更新原位替换。 */
  id: string
  kind: InteractionKind
  message: string
  options?: InteractionOption[]
  multiple?: boolean
  allowText?: boolean
  fields?: InteractionField[]
  /** 危险命令的操作：命令与它的工作目录。 */
  operation?: { label: string; target?: string }
  /** 能力申请附带的补充（JSON 文本）。 */
  detail?: string
  status: InteractionStatus
  answer?: InteractionAnswer
}

/** 模型用 `velaros:widget` 交来的小部件：HTML 片段或 SVG，界面在沙箱里显示。 */
export interface WidgetBlock {
  type: 'widget'
  /** 交来它的那次调用的身份，同一个小部件的重放原位替换。 */
  id: string
  title: string
  code: string
  /** 初始高度，像素。 */
  height: number
}

export interface ThinkingBlock {
  type: 'thinking'
  text: string
  streamId?: string
  translatedText?: string
  translatedLocale?: AppLocale
  translationVisible?: boolean
}

export interface ToolCallBlock {
  type: 'tool-call'
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
  /** 工具所属类别，由后端注入，前端直接用于渲染，不再需要工具名映射表 */
  categoryId?: ToolCategoryId
  /** 填入后表示该工具已执行完毕 */
  result?: unknown
  /** 发送给模型前裁剪过的工具结果 */
  serializedResult?: string
  /** 工具结果已移到隐藏的宿主资源文件中 */
  resultStoredExternally?: boolean
  /** 工具执行出错时的错误信息 */
  error?: string
  /** 是否正在执行 */
  isRunning?: boolean
  /** 工具开始执行的客户端时间戳 */
  startedAt?: number
  /** 工具结束执行的客户端时间戳 */
  finishedAt?: number
  /** 工具执行期间流式上报的进度文本，不进入模型历史 */
  progress?: string
  /** 工具执行期间上报的结构化展示标题，不进入模型历史 */
  title?: string
  /** 工具执行期间上报的结构化展示元数据，不进入模型历史 */
  metadata?: Record<string, unknown>
  /** 工具副作用语义，由后端计算后附加，前端无需解析结果 */
  effects?: StreamToolResultEffects
  /** Widget artifact lightweight reference; large content is stored externally. */
  widgetArtifact?: ChatSessionWidgetArtifactRef
  /** 当前内存/已水化的 widget artifact 版本快照，持久化主 session 时会卸载。 */
  widgetArtifactSnapshot?: ChatSessionWidgetArtifactVersion
  /** 工具提供给模型读取的图片数据，仅用于聊天界面预览，持久化时会卸载。 */
  modelImage?: StreamToolResultModelImage
  /** 工具提供给模型读取的有序内容块；二进制内容持久化时应卸载。 */
  modelContent?: ToolResultModelContentPart[]
}

export interface ChatSessionWidgetArtifactRef {
  artifactId: string
  versionId: string
}

export interface ChatSessionWidgetArtifactVersion extends ChatSessionWidgetArtifactRef {
  title: string
  htmlSource: string
  compiledHtml: string
  sessionId: string
  createdFromMessageId: string
  createdFromToolCallId: string
  createdAt: number
}

export interface AssistantGeneratedFileBlock {
  type: 'assistant-generated-file'
  id: string
  mediaType: string
  data?: string
  size: number
  filename?: string
  storedExternally?: boolean
}

export interface AssistantSourceBlock {
  type: 'assistant-source'
  id: string
  sourceType: 'url'
  url: string
  title?: string
}

export type ContentBlock =
  | TextBlock
  | ThinkingBlock
  | ToolCallBlock
  | ScriptExecutionBlock
  | InteractionBlock
  | WidgetBlock
  | AssistantGeneratedFileBlock
  | AssistantSourceBlock

export interface ChatAttachmentMeta {
  id: string
  kind: 'image' | 'file'
  name: string
  mediaType: string
  size: number
  path?: string
  lastModified?: number
}

export interface SerializedImageAttachment {
  id: string
  kind: 'image'
  filename: string
  mediaType: string
  data: string
  size: number
}

// ─── 渲染层消息（含 UI 状态，不跨 IPC） ───────────────────────────────────────

/**
 * 会话内的产品语义，与发给模型的 `role` 正交。
 *
 * `run-guidance` / `interaction-reply` 在模型协议里仍是 user role，但它们属于当前运行内部，
 * 不能被窗口分节、回卷或“最近一次用户诉求”等逻辑误判成一轮新对话。
 *
 * `system-notice` 同样是 user role，但它既不是用户说的、也不属于任何一次运行：它是宿主对会话
 * 本身做过的事（回溯截断等）的**留痕**，模型必须看见（否则会拿着旧对话去操作已经变了的世界），
 * 用户也必须看见（破坏性操作要留证据）。它不是一轮新诉求，不能被回溯、回填输入框或分节逻辑当成
 * turn-input——所有这类判定都走 `isConversationTurnInputMessage`，新增本档不需要逐处改判。
 */
export type ChatMessageConversationKind =
  | 'turn-input'
  | 'run-guidance'
  | 'interaction-reply'
  | 'system-notice'
  | 'assistant-output'

/** 系统通知是哪一类宿主留痕：会话回溯，或目标仍在进行中时宿主替用户接着开的一轮。 */
export type ChatMessageSystemNoticeKind = 'rewind' | 'goal-continuation'

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  /** 产品会话语义；缺失仅用于读取旧消息时按 role / guidanceStatus 推断。 */
  conversationKind?: ChatMessageConversationKind
  /** 一次用户提交触发的完整运行边界；用于上下文压缩识别最后一轮。 */
  runId?: string
  /** 当前聊天轮次边界；初始与 runId 相同，后续可细分多 turn 运行。 */
  turnId?: string
  /** 结构化内容块列表；纯文本时 blocks 只有一个 TextBlock */
  blocks: ContentBlock[]
  attachments?: ChatAttachmentMeta[]
  serialized?: SerializedMessage
  /** 用户原始 serialized payload 已移到隐藏的宿主资源文件中 */
  serializedStoredExternally?: boolean
  /** 用户在运行中补充给下一轮的引导消息状态。 */
  guidanceStatus?: 'awaiting-decision' | 'pending' | 'sent' | 'accepted' | 'applied' | 'paused'
  /** `conversationKind: 'system-notice'` 的类别，只决定界面上的图标；缺省是会话回溯。 */
  systemNoticeKind?: ChatMessageSystemNoticeKind
  /** 毫秒时间戳，由客户端本地生成 */
  timestamp: number
}

interface ChatMessageConversationSemanticInput {
  readonly role?: unknown
  readonly conversationKind?: unknown
  readonly guidanceStatus?: unknown
}

/** 旧消息只在读取时推断；所有新 user-role 消息创建路径都应显式写 conversationKind。 */
export function resolveChatMessageConversationKind(
  message: ChatMessageConversationSemanticInput
): ChatMessageConversationKind {
  // 持久化/IPC 外框可能只把 role 声明成 string；未知或非 user role 必须 fail closed，
  // 不能被分页、回卷和“最近一次用户诉求”逻辑误判成新一轮输入。
  if (message.role !== 'user') return 'assistant-output'
  if (
    message.conversationKind === 'turn-input' ||
    message.conversationKind === 'run-guidance' ||
    message.conversationKind === 'interaction-reply' ||
    message.conversationKind === 'system-notice'
  )
    return message.conversationKind

  return message.guidanceStatus ? 'run-guidance' : 'turn-input'
}

export function isConversationTurnInputMessage(
  message: ChatMessageConversationSemanticInput
): boolean {
  return resolveChatMessageConversationKind(message) === 'turn-input'
}

export function isRunGuidanceMessage(
  message: ChatMessageConversationSemanticInput
): boolean {
  return resolveChatMessageConversationKind(message) === 'run-guidance'
}

export function isSystemNoticeMessage(
  message: ChatMessageConversationSemanticInput
): boolean {
  return resolveChatMessageConversationKind(message) === 'system-notice'
}

// ─── IPC 传输格式（纯数据，主进程用来构造 CoreMessage） ───────────────────────

/**
 * 跨 IPC 传输的历史消息格式
 * 将 ChatMessage 的 blocks 扁平化，方便主进程直接转为 ai SDK CoreMessage
 */
export interface SerializedMessage {
  /** 来源 ChatMessage id，用于跨进程校验压缩边界。 */
  messageId?: string
  /**
   * 来源 ChatMessage 的产品会话语义。
   *
   * 模型协议只有 user/assistant 两种 role，宿主写的系统通知（回退说明）只能以 user role 传输——
   * 不带这个字段，主进程就分不清「用户说的」和「宿主替会话说的」，会把通知当成一轮真实用户诉求
   * （轮边界计数、尾保护窗口、下游消费方的信任级别全部按用户原话处理）。
   */
  conversationKind?: ChatMessageConversationKind
  /** 来源 ChatMessage runId。 */
  runId?: string
  /** 来源 ChatMessage turnId。 */
  turnId?: string
  /** 来源 ChatMessage timestamp，用于主进程校验压缩视图边界。 */
  timestamp?: number
  role: 'user' | 'assistant'
  /** 纯文本块 */
  textBlocks: string[]
  /** 用户消息中附带的图片输入，会按 image part 发送给模型 */
  imageAttachments?: SerializedImageAttachment[]
  /** 已完成的 tool call，用于重建多轮上下文 */
  toolCalls: Array<{
    toolCallId: string
    toolName: string
    /** 发送给模型前裁剪过的工具参数，避免生成文件等大输入被跨轮回放 */
    args: Record<string, unknown>
    /** 发送给模型前裁剪过的工具结果，避免跨次请求时上下文膨胀 */
    serializedResult?: string
  }>
}

export interface ExecutionProvideGuidanceRequest {
  sessionId: string
  message: SerializedMessage
}

export interface ChatTranslateThinkingRequest {
  sessionId: string
  messageId: string
  blockIndex: number
  text: string
  locale: AppLocale
  provider?: string
  model?: string
}

export interface ChatTranslateThinkingResponse {
  text: string
}

export type ChatSuggestionPhase = 'new-session' | 'next-turn'

export interface ChatSuggestionItem {
  id: string
  title: string
  prompt: string
  reason: string
  confidence: number
}

export interface ChatGenerateSuggestionsRequest {
  sessionId: string
  phase: ChatSuggestionPhase
  locale: AppLocale
  /** Opaque capability scope used by injected suggestion context providers. */
  scope?: CapabilityScopeId
  resourceId?: string
  scopeMetadata?: Record<string, unknown>
  scopeHint?: string
  /** next-turn only：renderer 已裁剪并序列化的最近对话。 */
  transcript?: string
  provider?: string
  model?: string
}

export interface ChatGenerateSuggestionsResponse {
  suggestions: ChatSuggestionItem[]
  sourceCount: number
}

// 手动压缩功能已移除(2026-07-18 用户裁决:压缩由内部看门自治);旧落盘数据里的 'manual'
// 在恢复时归一为 'auto'。
export type ChatContextCompactionTrigger = 'auto'

export type ChatContextOSSourceKind = string

export interface ChatContextOSSourceSnapshot {
  kind: ChatContextOSSourceKind
  count: number
  label: string
  estimatedChars?: LooseOptional<number>
  metadata?: Record<string, unknown>
}

export interface ChatContextOSSourceGraphSnapshot {
  sessionId: string
  capturedAt: number
  sources: ChatContextOSSourceSnapshot[]
}

export type ChatContextPipelineProfileId = string
export type ChatContextPipelineStageId = string
export type ChatContextBudgetLaneId = string

export type ChatContextPipelineStageStatus = 'completed' | 'skipped' | 'pending'

export interface ChatContextPipelineStageRun {
  id: ChatContextPipelineStageId
  required: boolean
  status: ChatContextPipelineStageStatus
  reason?: LooseOptional<string>
}

export interface ChatContextBudgetLaneDefinition {
  id: ChatContextBudgetLaneId
  priority: number
  minPercent: number
  maxPercent: number
}

export interface ChatContextPipelineRun {
  profile: ChatContextPipelineProfileId
  stages: ChatContextPipelineStageRun[]
  budgetLanes: ChatContextBudgetLaneDefinition[]
  notes: string[]
}

export interface ChatContextDebugTraceEntry {
  stage: ChatContextPipelineStageId
  action: 'inline' | 'summarize' | 'handle' | 'drop' | 'skip' | 'estimate' | 'retain'
  target: string
  reason: string
  score?: LooseOptional<number>
  metadata?: Record<string, unknown>
}

export type ChatContextRetrievalHandleKind = string

export interface ChatContextRetrievalHandle {
  id: string
  kind: ChatContextRetrievalHandleKind
  sessionId: string
  sourceMessageIndex: Nullable<number>
  role?: LooseOptional<SerializedMessage['role']>
  toolCallId?: LooseOptional<string>
  toolName?: LooseOptional<string>
  label: string
  summary: string
  estimatedChars: number
  priority: number
  metadata?: Record<string, unknown>
}

export type ChatContextRetentionAction =
  | 'keep-full'
  | 'keep-pinned'
  | 'summarize'
  | 'reference-only'
  | 'drop'

export interface ChatContextDroppedRange {
  startMessageIndex: number
  endMessageIndex: number
  action: ChatContextRetentionAction
  reason: string
  retrievalHandleIds: string[]
}

export interface ChatContextViewTokenStats {
  before: ContextUsageEstimate
  after: ContextUsageEstimate
  source: ChatContextUsageAccountingSource
  confidence: ChatContextUsageAccountingConfidence
}

export interface ChatContextViewRollbackMeta {
  parentViewId: Nullable<string>
  sourceMessageCount: number
  sourceLastMessageId: Nullable<string>
  sourceLastMessageTimestamp: Nullable<number>
  canRollback: boolean
  invalidationReasons: string[]
}

export interface ChatSessionContextView {
  id: string
  parentViewId: Nullable<string>
  sessionId: string
  trigger: ChatContextCompactionTrigger
  createdAt: number
  model: string
  sourceGraph: ChatContextOSSourceGraphSnapshot
  sourceMessageCount: number
  sourceLastMessageId: Nullable<string>
  sourceLastMessageTimestamp: Nullable<number>
  coveredMessageCount: number
  messages: DebugModelMessage[]
  estimatedBefore: ContextUsageEstimate
  estimatedAfter: ContextUsageEstimate
  removedMessages: number
  passes: number
  keptRecentTurns: number
  targetPercent: number
  usageSource: ChatContextUsageAccountingSource
  pipeline: ChatContextPipelineRun
  protectedEvidenceIds: string[]
  droppedRanges: ChatContextDroppedRange[]
  tokenStats: ChatContextViewTokenStats
  rollbackMeta: ChatContextViewRollbackMeta
  evidenceLedger: ChatContextEvidenceRecord[]
  retrievalHandles: ChatContextRetrievalHandle[]
  debugTrace: ChatContextDebugTraceEntry[]
  generatedTitle?: LooseOptional<string>
}

export interface ChatSessionContextViewStore {
  activeViewId: Nullable<string>
  views: ChatSessionContextView[]
  maxViews: number
}

export interface ChatAbortRequest {
  sessionId: string
}

export type ActiveContextArtifactKind = 'plan' | 'decision' | 'requirement'
export type ActiveContextArtifactScope = string
export type ActiveContextArtifactStatus = 'active' | 'completed' | 'archived'

export interface ActiveContextArtifact {
  id: string
  kind: ActiveContextArtifactKind
  scope: ActiveContextArtifactScope
  status: ActiveContextArtifactStatus
  sessionId: string
  resourceId?: LooseOptional<string>
  title: string
  content: string
  sourceMessageId?: LooseOptional<string>
  metadata?: Record<string, unknown>
  createdAt: number
  updatedAt: number
}

export type ChatGoalLifecycleAction =
  | 'resume'
  | 'pause'
  | 'block'
  | 'complete'
  | 'cancel'
  | 'remove'

export interface ChatUpdateGoalLifecycleResponse {
  goal: ActiveContextArtifact
}

export interface ChatGetGoalLifecycleRequest {
  sessionId: string
}

export interface ChatGetGoalLifecycleResponse {
  goal: Nullable<ActiveContextArtifact>
}

export interface ChatSessionToolResultPayload {
  /** A local copy retained for an explicitly approved task handoff; never grants access to another session. */
  handoff?: { sourceSessionId: string; sourceRef: string; sourceRefs?: string[] }

  serializedResult: string
  displayResult: unknown
  toolCallId?: string
  toolName?: string
  payloadRef?: string
  hash?: string
}

export interface ChatSessionPayloadSnapshot {
  sessionId: string
  userMessages: Record<string, SerializedMessage>
  /** assistant 消息的 serialized payload，卸载到文件以减少 localStorage 体积 */
  assistantMessages: Record<string, SerializedMessage>
  toolResults: Record<string, ChatSessionToolResultPayload>
  widgetArtifacts?: Record<string, ChatSessionWidgetArtifactVersion>
  generatedFiles?: Record<string, StreamAssistantGeneratedFilePayload>
}

export interface ChatPersistSessionPayloadsRequest {
  sessions: ChatSessionPayloadSnapshot[]
}

export interface ChatLoadSessionPayloadRequest {
  sessionId: string
}

// ─── Session State Disk Storage ───────────────────────────────────────────────

/**
 * folder 注册表单条：虚拟文件夹（会话组）元数据的唯一落盘真值。
 * 成员会话不再反范式复制 pin/排序等 folder 级字段。
 */
export interface ChatFolderRegistryEntry {
  id: string
  title: string
  titleManuallyEdited: boolean
  isPinned: boolean
  sidebarOrder: Nullable<number>
  /** 归档时间；null 表示正常显示，非空表示仅在归档页显示。 */
  archivedAt?: LooseOptional<number>
  /** 单独归档的成员；成员仍留在 folder 中，恢复时可回到原位置。 */
  archivedMembers?: Array<{
    memberSessionId: string
    archivedAt: number
  }>
  createdAt: number
  updatedAt: number
  /** 成员会话 id（每个成员一个固定资源范围）。 */
  memberSessionIds: string[]
  /** 当前活跃成员会话 id。 */
  activeMemberSessionId: string
}

/** folder 注册表磁盘快照（storage/chat/folders.json）。 */
export interface ChatFolderRegistrySnapshot {
  version: 1
  /** 当前活跃 folder；启动恢复 = 其 activeMemberSessionId 指向的成员会话。 */
  activeFolderId: string
  folders: ChatFolderRegistryEntry[]
  updatedAt: number
}

/** folder 注册表保存请求（整表覆盖写）。 */
export interface ChatSaveFolderRegistryRequest {
  snapshot: ChatFolderRegistrySnapshot
}

/** 按需加载子 Agent 执行线程详情。 */
export interface ChatLoadWorkerThreadDetailRequest {
  sessionId: string
  threadId: string
}

export interface ChatLoadWorkerThreadDetailResponse {
  workerThread: Nullable<Record<string, unknown>>
}

// ─── 流恢复快照 ─────────────────────────────────────────────────────────────────

export interface ChatStreamSnapshotCursor {
  sessionId: string
  afterSequence?: LooseOptional<number>
}

export interface ChatStreamSnapshotRequest {
  cursors?: ChatStreamSnapshotCursor[]
}

// ─── IPC 事件载荷 ──────────────────────────────────────────────────────────────

export interface StreamToolCallPayload {
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
  /** 工具所属类别，由后端 ToolRegistry 解析注入，前端直接用于渲染 */
  categoryId?: ToolCategoryId
}

export interface StreamReasoningPayload {
  id: string
  text: string
}

export interface StreamToolResultPayload {
  toolCallId: string
  result: unknown
  error?: string
  /** 工具执行产生的副作用语义，由后端计算后附加，前端无需解析结果 */
  effects?: StreamToolResultEffects
  /** 工具提供给模型读取的图片数据，renderer 用它做聊天内预览。 */
  modelImage?: StreamToolResultModelImage
  /** 工具提供给下一模型轮次的有序文本、图片与文件内容块。 */
  modelContent?: ToolResultModelContentPart[]
}

export interface StreamToolProgressPayload {
  toolCallId: string
  chunk: string
  timestamp?: number
}

export interface StreamToolMetadataPayload {
  toolCallId: string
  title?: string
  metadata?: Record<string, unknown>
  timestamp?: number
}

export interface StreamExecutionGraphPayload {
  kind: 'execution-graph'
  executionId: string
  sourceSessionId: string
  status: ExecutionStatus
  currentTaskId: Nullable<string>
  currentRecommendedAction: ExecutionTaskRecord['recommendedAction']
  currentExecutionAdvice: Nullable<ExecutionTaskExecutionAdvice>
  planView: Nullable<ExecutionPlanView>
  roleId: Nullable<AgentRoleId>
  roleLabel: Nullable<string>
  tasks: ExecutionTaskRecord[]
  events: ExecutionEventRecord[]
}

export type StreamDebugPayload =
  | StreamTurnContextPayload
  | StreamAssistantRawPayload
  | StreamExecutionGraphPayload

export type ChatStreamNoticeEvent = {
  type: 'notice'
  kind: string
  payload: unknown
}

export type ChatStreamEvent =
  | { type: 'reasoning'; payload: StreamReasoningPayload }
  | { type: 'tool-call'; payload: StreamToolCallPayload }
  | { type: 'tool-progress'; payload: StreamToolProgressPayload }
  | { type: 'tool-metadata'; payload: StreamToolMetadataPayload }
  | { type: 'tool-result'; payload: StreamToolResultPayload }
  | { type: 'worker-thread'; payload: StreamWorkerThreadPayload }
  | { type: 'state'; payload: StreamStatePayload }
  | { type: 'debug'; payload: StreamDebugPayload }
  | ChatStreamNoticeEvent
  | { type: 'end' }
  | { type: 'error'; payload: SerializedError }

/** IPC 信封：所有 stream 事件都携带 sourceSessionId，前端据此路由到正确 session */
export interface ChatStreamEventEnvelope {
  sourceSessionId: string
  event: ChatStreamEvent
  sequence?: number
}

export interface ChatHookSendTaskEvent {
  sessionId: string
  capabilityContext?: unknown
  messageId: string
  message: string
  timestamp: number
  /** 外部 hook 指定的发送配置覆盖（模型/运行模式/思考力度等）；省略则用目标上下文默认。 */
  config?: unknown
  /** hook 携带的图片输入（等价 composer 贴图/选图）；renderer 装配进 serialized.imageAttachments。 */
  imageAttachments?: SerializedImageAttachment[]
}

/**
 * hook 可见性操作的会话选中通知：主进程窗口前置后,让 renderer 把目标会话切成 UI 当前选中
 * （等价侧边栏点击）。sessionId 可为成员 id 或 folder id,renderer 用与 send_task 同一套解析。
 * 没有这一步时 focus/send 只有 OS 级窗口聚焦——已存在会话的界面永远不切换（真机踩坑）。
 */
export interface ChatHookFocusSessionEvent {
  sessionId: string
}

/** hook provide_guidance：向运行中的会话追加用户引导（renderer 负责入会话+持久化）。 */
export interface ChatHookProvideGuidanceEvent {
  sessionId: string
  messageId: string
  message: string
  timestamp: number
}

/** hook bridge_ping：主进程探测 renderer hook 桥活性的 ping 事件；renderer 收到后以同 nonce 回 pong。 */
export interface ChatHookBridgePingEvent {
  nonce: string
}

/**
 * hook resolve_confirmation：主进程 headless 放行确认后,通知 renderer 对目标会话重新进入
 * streaming 态(prepareSessionStreamStart + markSessionStreaming)。UI 点按钮走
 * useChatExecutionResolveConfirmation 会自己 re-prime;hook 批准绕过 renderer,不补这一步
 * 则恢复流(tool-result+后续回答)会被当迟到输入丢弃、不落 state store。
 */
export interface ChatHookResolveConfirmationEvent {
  confirmationId?: string
  sessionId: string
}

export type BackendLogNotificationLevel = 'warn' | 'error' | 'fatal'
export type BackendLogNotificationTone = 'warning' | 'error'

export interface BackendLogNotificationEvent {
  id: string
  title: string
  tone: BackendLogNotificationTone
  level: BackendLogNotificationLevel
  scope: string
  timestamp: number
}

/**
 * 恢复日志里的一项。`delta` 是旧版本的正文增量：当前运行时整段下发正文，只有升级前中断的运行
 * 留下的日志里还会有它，渲染端只确认序号不投影。
 */
export type ChatStreamSnapshotItem =
  | { kind: 'delta'; sequence: number; text: string }
  | { kind: 'event'; sequence: number; event: ChatStreamEvent }

export interface ChatStreamSnapshot {
  sourceSessionId: string
  isStreaming: boolean
  latestSequence: number
  items: ChatStreamSnapshotItem[]
}
