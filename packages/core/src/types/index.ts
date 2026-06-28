import type { WorkspaceSpaceKind } from '../constants/workspaceSpaces'
import type { SerializedError } from '../error'
import type { ContextUsageEstimate } from '../utils/contextUsage'

import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  BrowserControlMode,
  ChatPromptFeatureId,
  CodingOrchestratorMode,
  DebugModelMessage,
  StreamAssistantRawPayload,
  StreamToolResultEffects,
  StreamTurnContextPayload,
  StreamWorkerThreadPayload,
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
import type { VelarHookSendTaskConfig } from './hooks'
import type { RunProfileSelectionId } from './runProfile'
import type {
  MemorySaveCardBlock,
  ScheduledTaskProposalBlock,
  SessionLineageContext,
} from './storage'
import type {
  AgentProviderAdapterConfig,
  AgentRoleId,
  AppLocale,
  BrowserElementSelection,
  ChatProviderId,
} from './system'
import type { SystemToolInstallSuggestionBlock } from './systemTool'
import type { ReasoningLevel, ThinkingDepth } from './team'
import type {
  CapabilityAutoApprovalNoticeBlock,
  ToolCategoryId,
  ToolSurfaceProfileId,
  UserActionCardBlock,
} from './tool'
import type { WorkspaceAutoApprovalNoticeBlock, WorkspaceSwitchSuggestionBlock } from './workspace'

export * from './agent'
export * from './appResourcePlugin'
export * from './chatRuntime'
export * from './codeIntelligence'
export * from './devWorkbench'
export * from './execution'
export * from './knowledge'
export * from './runProfile'
export * from './scheduledTask'
export * from './skill'
export * from './storage'
export * from './subAgentTask'
export * from './system'
export * from './systemTool'
export * from './team'
export * from './tool'
export * from './workbench'
export * from './workspace'

// ─── 消息内容块 ───────────────────────────────────────────────────────────────

export interface TextBlock {
  type: 'text'
  text: string
  tone?: 'default' | 'error'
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
  /** 工具结果已移到隐藏系统工作区文件中 */
  resultStoredInWorkspace?: boolean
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
  /** Widget artifact 轻量引用；大内容放在 workspace payload 中。 */
  widgetArtifact?: ChatSessionWidgetArtifactRef
  /** 当前内存/已水化的 widget artifact 版本快照，持久化主 session 时会卸载。 */
  widgetArtifactSnapshot?: ChatSessionWidgetArtifactVersion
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
  workspaceContextId?: string
  createdFromMessageId: string
  createdFromToolCallId: string
  createdAt: number
}

export interface HtmlArtifactBlock {
  type: 'html-artifact'
  artifactId: string
  protocolVersion?: string
  title: string
  html: string
  protocolText?: string
  protocolDiagnostics?: HtmlArtifactProtocolDiagnostic[]
  patches?: HtmlArtifactRenderPatch[]
  patchRevision?: number
  isStreaming?: boolean
  initialHeight?: number
  updateCount?: number
  createdAt?: number
  updatedAt?: number
}

export type HtmlArtifactRenderPatch =
  | { type: 'replace'; target?: string; html: string }
  | { type: 'append'; target?: string; html: string }
  | { type: 'style'; styleId: string; css: string }
  | { type: 'script'; scriptId: string; code: string }

export interface HtmlArtifactProtocolDiagnostic {
  code: string
  message: string
  phase: 'protocol'
  patchType?: HtmlArtifactRenderPatch['type']
  patchId?: string
  createdAt?: number
}

export type ContentBlock =
  | TextBlock
  | ThinkingBlock
  | ToolCallBlock
  | HtmlArtifactBlock
  | SystemToolInstallSuggestionBlock
  | CapabilityAutoApprovalNoticeBlock
  | UserActionCardBlock
  | WorkspaceSwitchSuggestionBlock
  | WorkspaceAutoApprovalNoticeBlock
  | MemorySaveCardBlock
  | ScheduledTaskProposalBlock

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

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  /** 一次用户提交触发的完整运行边界；用于上下文压缩识别最后一轮。 */
  runId?: string
  /** 当前聊天轮次边界；初始与 runId 相同，后续可细分多 turn 运行。 */
  turnId?: string
  /** 结构化内容块列表；纯文本时 blocks 只有一个 TextBlock */
  blocks: ContentBlock[]
  attachments?: ChatAttachmentMeta[]
  /** 用户在浏览器拾取模式中选择的页面元素，仅用于前端展示与会话恢复。 */
  browserElementSelections?: BrowserElementSelection[]
  serialized?: SerializedMessage
  /** 用户原始 serialized payload 已移到隐藏系统工作区文件中 */
  serializedStoredInWorkspace?: boolean
  /** 用户在运行中补充给下一轮的引导消息状态。 */
  guidanceStatus?: 'awaiting-decision' | 'pending' | 'sent'
  /**
   * 该用户消息是从另一个工作区「转交」过来的接力开场消息（用户确认切换工作区后注入）。
   * 仅用于前端展示与会话恢复——记录来源工作区，渲染「由X工作区转交」标记。
   */
  handoffFromSpace?: WorkspaceSpaceKind
  /** 毫秒时间戳，由客户端本地生成 */
  timestamp: number
}

// ─── IPC 传输格式（纯数据，主进程用来构造 CoreMessage） ───────────────────────

/**
 * 跨 IPC 传输的历史消息格式
 * 将 ChatMessage 的 blocks 扁平化，方便主进程直接转为 ai SDK CoreMessage
 */
export interface SerializedMessage {
  /** 来源 ChatMessage id，用于跨进程校验压缩边界。 */
  messageId?: string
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

export interface ChatSendRequest {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  workspaceRoot?: LooseOptional<string>
  messages: SerializedMessage[]
  modelContextView?: LooseOptional<ChatSendContextView>
  sessionLineage?: LooseOptional<SessionLineageContext>
  locale?: AppLocale
  provider?: ChatProviderId
  thinkingDepth?: ThinkingDepth
  /** Composer 思考力度 5 档（off/low/medium/high/ultra）；优先于 thinkingDepth，决定本次请求 reasoning 力度。 */
  reasoningLevel?: ReasoningLevel
  model?: string
  promptFeatures?: ChatPromptFeatureId[]
  goalMode?: boolean
  /** 纯聊天模式，与 space 正交：由 active context 的 pureChatMode 显式传入，不再由 space===System 推断。 */
  pureChatMode?: boolean
  space?: WorkspaceSpaceKind
  browserControlMode?: BrowserControlMode
  orchestratorMode?: CodingOrchestratorMode
  runProfile?: RunProfileSelectionId
  selectedSkillIds?: string[]
  toolSurfaceProfile?: ToolSurfaceProfileId
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  developerContext?: LooseOptional<AgentDeveloperContext>
}

export interface ExecutionProvideGuidanceRequest {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  message: SerializedMessage
}

export interface ChatTranslateThinkingRequest {
  sessionId: string
  messageId: string
  blockIndex: number
  text: string
  locale: AppLocale
  provider?: ChatProviderId
  model?: string
  thinkingDepth?: ThinkingDepth
}

export interface ChatTranslateThinkingResponse {
  text: string
}

export type ChatContextCompactionTrigger = 'manual' | 'auto'

export interface ChatSendContextView {
  viewId: string
  messages: DebugModelMessage[]
  coveredMessageCount: number
  sourceLastMessageId: Nullable<string>
  sourceLastMessageTimestamp: Nullable<number>
}

export type ChatContextOSSourceKind =
  | 'visible-transcript'
  | 'active-context'
  | 'evidence-ledger'
  | 'workspace-payload'
  | 'terminal-log'
  | 'workspace-revision'
  | 'memory'
  | 'knowledge'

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

export type ChatContextPipelineProfileId =
  | 'pre-send-discovery'
  | 'post-run-cleanup'
  | 'manual-aggressive'
  | 'auto-conservative'
  | 'team-worker-minimal'
  | 'recovery-safe'

export type ChatContextPipelineStageId =
  | 'usage-telemetry'
  | 'task-boundary'
  | 'intent-snapshot'
  | 'active-anchor'
  | 'work-route-evidence'
  | 'pinned-evidence'
  | 'sanitizer'
  | 'context-attention'
  | 'intent-relevance-rank'
  | 'retention-planner'
  | 'dynamic-discovery'
  | 'summary-assembler'
  | 'persist-view'

export type ChatContextBudgetLaneId =
  | 'system-tools'
  | 'active-context'
  | 'recent-turns'
  | 'pinned-evidence'
  | 'summary'
  | 'retrieval-handles'
  | 'output-reserve'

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

export type ChatContextRetrievalHandleKind =
  | 'message'
  | 'tool-result'
  | 'terminal-log'
  | 'evidence'
  | 'memory'
  | 'knowledge'
  | 'workspace-payload'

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

export interface ChatContextRetrievePayloadRequest {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  handleId: string
  jsonPath?: LooseOptional<string>
  retrievalScopeId?: LooseOptional<string>
  sessionLineage?: LooseOptional<SessionLineageContext>
  reason?: LooseOptional<string>
  maxChars?: LooseOptional<number>
}

export interface ChatContextRetrievedPayload {
  handleId: string
  sessionId: string
  found: boolean
  kind: ChatContextRetrievalHandleKind | 'unknown'
  content: Nullable<string>
  repeated: boolean
  retrievalCount: number
  warning?: LooseOptional<string>
  metadata?: Record<string, unknown>
}

export interface ChatContextSearchConversationHistoryRequest {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  query: string
  retrievalScopeId?: LooseOptional<string>
  sessionLineage?: LooseOptional<SessionLineageContext>
  maxResults?: LooseOptional<number>
  maxChars?: LooseOptional<number>
}

export interface ChatContextSearchConversationHistoryItem {
  handleId: string
  messageId: string
  messageIndex: number
  role: SerializedMessage['role'] | ChatMessage['role']
  timestamp: number
  score: number
  matchReasons: string[]
  pathHints: string[]
  symbolHints: string[]
  recencyScore: number
  errorFingerprint: Nullable<string>
  summary: string
  matchedText: Nullable<string>
  toolNames: string[]
}

export interface ChatContextSearchConversationHistoryResult {
  sessionId: string
  query: string
  totalMessages: number
  items: ChatContextSearchConversationHistoryItem[]
  trace: ChatContextRetrievalQueryTraceEntry
  retryHints?: LooseOptional<string[]>
  warning?: LooseOptional<string>
}

export interface ChatContextReadEvidenceRequest {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  evidenceId: string
  retrievalScopeId?: LooseOptional<string>
  sessionLineage?: LooseOptional<SessionLineageContext>
  maxChars?: LooseOptional<number>
}

export interface ChatContextReadEvidenceResult {
  sessionId: string
  evidenceId: string
  found: boolean
  evidence: Nullable<ChatContextEvidenceRecord>
  payloadHandleId: Nullable<string>
  repeated?: boolean
  retrievalCount?: number
  warning?: LooseOptional<string>
}

export interface ChatContextReadToolPayloadRequest {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  toolCallId?: string
  payloadRef?: string
  jsonPath?: LooseOptional<string>
  retrievalScopeId?: LooseOptional<string>
  sessionLineage?: LooseOptional<SessionLineageContext>
  reason?: LooseOptional<string>
  maxChars?: LooseOptional<number>
}

export interface ChatContextSearchTerminalOutputRequest {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  query: string
  retrievalScopeId?: LooseOptional<string>
  sessionLineage?: LooseOptional<SessionLineageContext>
  maxResults?: LooseOptional<number>
  maxChars?: LooseOptional<number>
}

export interface ChatContextSearchTerminalOutputItem {
  handleId: string
  toolCallId: string
  logPath: string
  source: string
  score: number
  matchReasons: string[]
  snippet: string
  truncated: boolean
  warning?: LooseOptional<string>
}

export interface ChatContextSearchTerminalOutputResult {
  sessionId: string
  query: string
  items: ChatContextSearchTerminalOutputItem[]
  trace: ChatContextRetrievalQueryTraceEntry
  retryHints?: LooseOptional<string[]>
  warning?: LooseOptional<string>
}

export interface ChatContextRetrievalIndexSourceFingerprint {
  stateMtimeMs: Nullable<number>
  payloadMtimeMs: Nullable<number>
  payloadFingerprint: Nullable<string>
}

export type ChatContextRetrievalQueryKind = 'conversation-history' | 'terminal-output' | 'evidence'

export interface ChatContextRetrievalScoreBucket {
  label: string
  minScore: number
  maxScore: number
  count: number
}

export interface ChatContextRetrievalScoreStats {
  min: Nullable<number>
  max: Nullable<number>
  average: Nullable<number>
  buckets: ChatContextRetrievalScoreBucket[]
}

export interface ChatContextRetrievalQueryTraceEntry {
  id: string
  sessionId: string
  retrievalScopeId: string
  kind: ChatContextRetrievalQueryKind
  query: string
  normalizedQuery: string
  requestedAt: number
  repeated: boolean
  retrievalCount: number
  totalCandidates: number
  matchedCount: number
  returnedCount: number
  topScore: Nullable<number>
  topHandleIds: string[]
  matchReasons: string[]
  scoreStats: ChatContextRetrievalScoreStats
  warning?: LooseOptional<string>
}

export type ChatContextRetrievalIndexLoadSource =
  | 'fresh-index'
  | 'rebuilt-index'
  | 'missing-index'
  | 'invalid-index'
  | 'stale-index'

export interface ChatContextRetrievalIndexDiagnostics {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  indexPath: string
  exists: boolean
  fresh: boolean
  staleReason: Nullable<string>
  builtAt: Nullable<number>
  sourceFingerprint: Nullable<ChatContextRetrievalIndexSourceFingerprint>
  currentFingerprint: ChatContextRetrievalIndexSourceFingerprint
  messageCount: number
  toolPayloadCount: number
  evidenceCount: number
  logReferenceCount: number
  artifactReferenceCount: number
  lastLoadSource: Nullable<ChatContextRetrievalIndexLoadSource>
  lastBuildDurationMs: Nullable<number>
  lastBuiltAt: Nullable<number>
  recentQueries: ChatContextRetrievalQueryTraceEntry[]
}

export interface ChatContextRetrievalIndexDiagnosticsRequest {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
}

export type ChatWorkspaceCrewDebugScope =
  | { kind: 'crew' }
  | { kind: 'instance'; instanceId: string }
  | { kind: 'run'; runId: string }
  | { kind: 'envelope'; envelopeId: string }

export interface ChatWorkspaceCrewPresenceSnapshotRequest {
  sessionId: string
}

export interface ChatWorkspaceCrewDebugSnapshotRequest {
  sessionId: string
  selectedScope?: LooseOptional<ChatWorkspaceCrewDebugScope>
}

export interface ChatWorkspaceCrewDebugSnapshotChangedEvent {
  sessionId: string
  eventId: string
  sequence: number
  kind: string
  instanceId?: LooseOptional<string>
  runId?: LooseOptional<string>
  envelopeId?: LooseOptional<string>
}

export interface ChatWorkspaceCrewInstanceCancelRequest {
  sessionId: string
  instanceId: string
  reason?: LooseOptional<string>
}

export interface ChatWorkspaceCrewEnvelopeRetryRequest {
  sessionId: string
  envelopeId: string
  reason?: LooseOptional<string>
}

export interface ChatWorkspaceCrewSessionReconcileRequest {
  sessionId: string
  reason?: LooseOptional<string>
}

export interface ChatWorkspaceCrewSessionClearRequest {
  sessionId: string
  reason?: LooseOptional<string>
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

/**
 * 上次模型轮次结束时的工作区真值快照。
 *
 * - `workspaceRevisionByPath`：路径到内核最新版本的映射。
 * - `workspaceExternallyTouchedPaths`：冷却窗口之外被文件监听看到的外部触碰路径。
 *
 * 手动压缩这条不经过轮次内运行时的链路，必须由上层聊天服务从
 * `WorkspaceTruthRegistry` 主动注入，否则 `ContextEvidenceLedger.reconcileEvidenceFreshness`
 * 会拿不到任何 truth，导致过期 read 仍以 fresh 形态被注回置顶证据块。
 */
export interface ChatCompactContextWorkspaceTruth {
  workspaceRevisionByPath: Readonly<Record<string, string>>
  workspaceExternallyTouchedPaths: readonly string[]
}

export interface ChatCompactContextRequest {
  sessionId: string
  messages: SerializedMessage[]
  sourceMessageCount: number
  sourceLastMessageId?: LooseOptional<string>
  sourceLastMessageTimestamp?: LooseOptional<number>
  parentViewId?: LooseOptional<string>
  trigger: ChatContextCompactionTrigger
  model?: string
  contextWindow?: LooseOptional<number>
  systemPromptAppend?: LooseOptional<string>
  minPercent?: LooseOptional<number>
  evidenceLedger?: ChatContextEvidenceRecord[]
  /**
   * 由 ChatService 在 IPC 接到 compaction 请求时从 WorkspaceTruthRegistry 拉取并附上的
   * 工作区真值；renderer 不需要也无法构造这个字段，IPC schema 不暴露它。
   */
  workspaceTruth?: ChatCompactContextWorkspaceTruth
}

export interface ChatCompactContextResponse {
  compacted: boolean
  view: Nullable<ChatSessionContextView>
  estimatedBefore: ContextUsageEstimate
  skippedReason?: 'below-threshold' | 'no-reduction' | 'empty-history'
}

export interface ChatAbortRequest {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
}

export type ActiveContextArtifactKind = 'plan' | 'decision' | 'requirement'
export type ActiveContextArtifactScope = 'session' | 'workspace'
export type ActiveContextArtifactStatus = 'active' | 'completed' | 'archived'

export interface ActiveContextArtifact {
  id: string
  kind: ActiveContextArtifactKind
  scope: ActiveContextArtifactScope
  status: ActiveContextArtifactStatus
  sessionId: string
  workspaceRoot?: LooseOptional<string>
  title: string
  content: string
  sourceMessageId?: LooseOptional<string>
  metadata?: Record<string, unknown>
  createdAt: number
  updatedAt: number
}

export interface ActiveContextUpsertInput {
  id?: string
  kind: ActiveContextArtifactKind
  scope?: ActiveContextArtifactScope
  status?: ActiveContextArtifactStatus
  workspaceRoot?: LooseOptional<string>
  title: string
  content: string
  sourceMessageId?: LooseOptional<string>
  metadata?: Record<string, unknown>
}

export interface ActiveContextListOptions {
  status?: ActiveContextArtifactStatus | 'all'
  kinds?: ActiveContextArtifactKind[]
  workspaceRoot?: LooseOptional<string>
}

export interface ActiveContextArchiveFilter {
  ids?: string[]
  kinds?: ActiveContextArtifactKind[]
  workspaceRoot?: LooseOptional<string>
}

export type ActiveContextGovernanceAction =
  | 'keep'
  | 'suggest-complete'
  | 'suggest-archive'
  | 'review'

export type ActiveContextGovernanceSeverity = 'low' | 'medium' | 'high'

export interface ActiveContextGovernanceSuggestion {
  id: string
  artifactId: string
  kind: ActiveContextArtifactKind
  status: ActiveContextArtifactStatus
  title: string
  action: ActiveContextGovernanceAction
  severity: ActiveContextGovernanceSeverity
  score: number
  reason: string
  ageMs: number
  inactiveMs: number
  metadata?: Record<string, unknown>
}

export interface ActiveContextGovernanceOptions {
  workspaceRoot?: LooseOptional<string>
  now?: LooseOptional<number>
  staleAfterMs?: LooseOptional<number>
  completedArchiveAfterMs?: LooseOptional<number>
  maxActiveArtifacts?: LooseOptional<number>
}

export interface ActiveContextGovernanceReport {
  sessionId: string
  generatedAt: number
  activeCount: number
  completedCount: number
  archivedCount: number
  maxActiveArtifacts: number
  suggestions: ActiveContextGovernanceSuggestion[]
  summary: string
}

export type ActiveContextGovernanceDecision = 'accept' | 'reject' | 'ignore'

export interface ActiveContextApplyGovernanceDecisionInput {
  suggestionId: string
  artifactId: string
  action: ActiveContextGovernanceAction
  decision: ActiveContextGovernanceDecision
  reason?: LooseOptional<string>
}

export interface ActiveContextGovernanceApplyResult {
  artifact: Nullable<ActiveContextArtifact>
  report: ActiveContextGovernanceReport
}

export interface ChatActiveContextRequest {
  sessionId: string
}

export interface ChatAssessActiveContextGovernanceRequest {
  sessionId: string
  options?: ActiveContextGovernanceOptions
}

export interface ChatApplyActiveContextGovernanceRequest extends ActiveContextApplyGovernanceDecisionInput {
  sessionId: string
  options?: ActiveContextGovernanceOptions
}

export interface ChatArchiveActiveContextRequest {
  sessionId: string
  filter: ActiveContextArchiveFilter
}

export interface ChatSessionWorkspaceToolResultPayload {
  serializedResult: string
  displayResult: unknown
  toolCallId?: string
  toolName?: string
  payloadRef?: string
  hash?: string
}

export interface ChatSessionWorkspacePayloadSnapshot {
  sessionId: string
  userMessages: Record<string, SerializedMessage>
  /** assistant 消息的 serialized payload，卸载到文件以减少 localStorage 体积 */
  assistantMessages: Record<string, SerializedMessage>
  toolResults: Record<string, ChatSessionWorkspaceToolResultPayload>
  widgetArtifacts?: Record<string, ChatSessionWidgetArtifactVersion>
}

export interface ChatPersistSessionWorkspacePayloadsRequest {
  sessions: ChatSessionWorkspacePayloadSnapshot[]
}

export interface ChatLoadSessionWorkspacePayloadRequest {
  sessionId: string
}

// ─── Session State Disk Storage ───────────────────────────────────────────────

export interface ChatSessionStateTimelineSnapshot {
  key: string
  messages: ChatMessage[]
  messagePaging?: LooseOptional<ChatMessagePaging>
}

export interface ChatMessagePaging {
  /** 当前 messages[] 在全量数组中的起始下标 */
  loadedFromIndex: number
  /** 全量消息数 */
  totalCount: number
}

/**
 * 会话磁盘快照的规范 JSON 形状。
 *
 * - 写出：`serializeSessionForDisk`（renderer，不含 executionGraph）
 * - 重组：`ChatStateStore.loadAllSessions` → `entry.data`
 * - 持久化 v4：manifest 中的 `session` 为去掉 messages 后的 metadata；完整快照由上述路径重组
 *
 * renderer `chatTypes.StoredChatSession` 与之同构。
 */
export interface StoredChatSession {
  id: string
  kind?: LooseOptional<'chat' | 'dev' | 'memory'>
  title: string
  titleManuallyEdited?: boolean
  createdAt: number
  updatedAt: number
  thinkingDepth?: ThinkingDepth
  goalMode?: boolean
  space?: WorkspaceSpaceKind
  pureChatMode?: boolean
  toolSurfaceProfile?: ToolSurfaceProfileId
  selectedProvider?: LooseOptional<string>
  selectedModel?: string
  projectRef?: LooseOptional<string>
  workspaceVersion?: number
  activeWorkspaceContextId?: string
  workspaceContexts?: unknown[]
  messages: ChatMessage[]
  messageRunMarkers?: unknown[]
  isStreaming?: boolean
  runtime?: Record<string, unknown>
  contextView?: LooseOptional<ChatSessionContextView>
  contextViewStore?: ChatSessionContextViewStore
  trace?: unknown[]
  turnContexts?: unknown[]
  workerThreads?: unknown[]
  crewAgentRuns?: unknown[]
  checkpoints?: unknown
  headSnapshot?: LooseOptional<Record<string, unknown>>
  branches?: unknown[]
  activeBranchId?: string
  workspaceSourceRoot?: LooseOptional<string>
  messagePaging?: LooseOptional<ChatMessagePaging>
}

export interface ChatSessionStateSaveSnapshot {
  version: 4
  /** 已移除时间线消息数组的 `StoredChatSession` 元数据。 */
  session: Record<string, unknown>
  timelines: ChatSessionStateTimelineSnapshot[]
  /** 子 Agent 执行线程独立保存，不写入 session manifest。 */
  workerThreads?: unknown[]
}

/**
 * 单个 session 状态的保存请求。
 * snapshot 是 renderer 侧已拆分的 metadata + timeline windows。
 */
export interface ChatSaveSessionStateRequest {
  sessionId: string
  snapshot?: LooseOptional<ChatSessionStateSaveSnapshot>
  /** Renderer 当前 active session；用于下次启动恢复关闭前所在会话。 */
  activeSessionId?: LooseOptional<string>
}

/** 单个 session 磁盘文件记录。 */
export interface ChatSessionStateDiskEntry {
  sessionId: string
  /** JSON 序列化的 {@link StoredChatSession}。 */
  data: string
}

/** 启动首屏快速恢复：先返回最近 session 的可显示窗口，再由 renderer 后台补全全部 session。 */
export interface ChatStartupSessionStateResponse {
  activeEntry: Nullable<ChatSessionStateDiskEntry>
  sessionCount: number
}

/** 启动时批量返回所有已保存的 session 状态。 */
export interface ChatLoadAllSessionStatesResponse {
  sessions: ChatSessionStateDiskEntry[]
}

/**
 * 按需加载较老消息的请求。
 *
 * beforeIndex: 当前已加载部分在全量数组中的起始下标（即 messages[beforeIndex..]已在内存中）。
 * count: 本次期望加载多少条消息。
 */
export interface ChatLoadOlderMessagesRequest {
  sessionId: string
  /** 当前 workspace context；省略时读取 session 顶层 timeline。 */
  workspaceContextId?: LooseOptional<string>
  /** 当前活动分支；省略时由磁盘 manifest 的 activeBranchId 兜底。 */
  branchId?: LooseOptional<string>
  /** 已在内存中的消息在全量数组里的起始位置 */
  beforeIndex: number
  /** 期望加载的条数 */
  count: number
}

/** 加载较老消息的响应。 */
export interface ChatLoadOlderMessagesResponse {
  /** 载入的消息（按时间顺序） */
  messages: ChatMessage[]
  /** 这批消息在全量数组里的起始位置 */
  loadedFromIndex: number
  /** 是否还有更老的消息 */
  hasMore: boolean
}

/** 按需加载子 Agent 执行线程详情。 */
export interface ChatLoadWorkerThreadDetailRequest {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  threadId: string
}

export interface ChatLoadWorkerThreadDetailResponse {
  workerThread: Nullable<Record<string, unknown>>
}

// ─── Session Search ───────────────────────────────────────────────────────────

export type ChatSessionSearchMatchType = 'keyword'

export interface ChatSessionSearchRequest {
  query: string
  limit?: LooseOptional<number>
  kinds?: LooseOptional<Array<'chat' | 'dev' | 'memory'>>
}

export interface ChatSessionSearchMatch {
  workspaceContextId?: LooseOptional<string>
  messageId: string
  messageIndex: number
  role: SerializedMessage['role'] | ChatMessage['role']
  timestamp: number
  score: number
  matchType: ChatSessionSearchMatchType
  snippet: string
}

export interface ChatSessionSearchResultGroup {
  sessionId: string
  title: string
  kind: 'chat' | 'dev' | 'memory'
  createdAt: number
  updatedAt: number
  topScore: number
  matches: ChatSessionSearchMatch[]
}

export interface ChatSessionSearchResponse {
  query: string
  groups: ChatSessionSearchResultGroup[]
}

export interface ChatStreamSnapshotCursor {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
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
  /** 后端从工具结果中抽取的上下文证据，供压缩/召回 pipeline 使用 */
  evidence?: ChatContextEvidenceRecord[]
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
  kind:
    | 'capability-auto-approval'
    | 'user-action-card'
    | 'workspace-auto-approval'
    | 'workspace-switch'
    | 'system-tool-install'
    | 'scheduled-task-proposal'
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
export interface ChatStreamDeltaEnvelope {
  sourceSessionId: string
  sourceWorkspaceContextId?: LooseOptional<string>
  text: string
  sequence?: number
}

export interface ChatStreamEventEnvelope {
  sourceSessionId: string
  sourceWorkspaceContextId?: LooseOptional<string>
  event: ChatStreamEvent
  sequence?: number
}

export interface ChatDevSessionUpsertEvent {
  sessionId: string
  title: string
  objective: string
  workspaceRoot: string
  taskId: string
  runId: Nullable<string>
  createdAt: number
  activate?: boolean
  isStreaming?: boolean
}

export interface ChatHookSendTaskEvent {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  workspaceRoot?: LooseOptional<string>
  messageId: string
  message: string
  timestamp: number
  /** 外部 hook 指定的发送配置覆盖（模型/运行模式/思考力度等）；省略则用目标上下文默认。 */
  config?: VelarHookSendTaskConfig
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

export type ChatStreamSnapshotItem =
  | { kind: 'delta'; sequence: number; text: string }
  | { kind: 'event'; sequence: number; event: ChatStreamEvent }

export interface ChatStreamSnapshot {
  sourceSessionId: string
  sourceWorkspaceContextId?: LooseOptional<string>
  isStreaming: boolean
  latestSequence: number
  items: ChatStreamSnapshotItem[]
}

export interface ListProviderModelsRequest {
  provider: ChatProviderId
  apiKey: string
  baseURL: string
  defaultModel?: string
  adapter?: LooseOptional<AgentProviderAdapterConfig>
}

export interface ValidateProviderRuntimeRequest {
  provider: ChatProviderId
  apiKey: string
  baseURL: string
  defaultModel?: string
  adapter?: LooseOptional<AgentProviderAdapterConfig>
}

export * from './hooks'

// ─── 配置 ─────────────────────────────────────────────────────────────────────

export interface ChatConfig {
  provider: ChatProviderId
  apiKey: string
  baseURL: string
  model: string
  systemPromptAppend: string
}
