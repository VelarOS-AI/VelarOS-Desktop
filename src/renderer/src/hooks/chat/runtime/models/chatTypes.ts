import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  BrowserElementSelection,
  ChatAttachmentMeta,
  ChatContextCompactionTrigger,
  ChatContextEvidenceRecord,
  ChatMessage,
  ChatPromptFeatureId,
  ChatProviderId,
  ChatSessionContextView,
  ChatSessionContextViewStore,
  CodingOrchestratorMode,
  RunProfileSelectionId,
  SerializedMessage,
  StreamAssistantRawPayload,
  StreamContextAttentionTraceEntry,
  StreamContextUsageEstimateSource,
  StreamContextUsageLedgerEntry,
  StreamContextUsagePressureKind,
  StreamContextUsageZoneDiagnostic,
  StreamExecutionGraphPayload,
  StreamTurnContextPayload,
  StreamUsageTelemetryPayload,
  StreamWorkerThreadPayload,
  ToolSurfaceProfileId,
  UserActionCard,
  WorkspaceAutoApprovalNotice,
  WorkspaceCheckpointDiffFailure,
  WorkspaceCheckpointFileDiff,
  WorkspaceCheckpointSnapshot,
} from '@velaros/core/types'
import type { ReasoningLevel, TeamExecutionPhase, ThinkingDepth } from '@velaros/core/types'

import type { DebugIpcTapEvent, DebugNetworkEntry } from '@hooks/debug/debugTraceTypes'

export type ChatRunStatus =
  | 'idle'
  | 'running'
  | 'completed'
  | 'aborted'
  | 'failed'
  | 'awaiting-confirmation'
  | 'awaiting-input'

export type ChatMessageRunMarkerStatus = Exclude<ChatRunStatus, 'idle' | 'running'>
export type ChatMessageRunMarkerTurnKind = 'turn' | 'totalTurns'
export type ChatSessionKind = 'chat' | 'dev' | 'memory'
export type ChatRuntimeContextUsageEstimateSource =
  | StreamContextUsageEstimateSource
  | 'context-view-compaction'

export interface ChatMessageWorkspaceCheckpointDiff {
  capturedAt: number
  changes: WorkspaceCheckpointFileDiff[]
  failedRoots: WorkspaceCheckpointDiffFailure[]
  error: Nullable<string>
}

export interface ChatMessageRunMarker {
  messageId: string
  status: ChatMessageRunMarkerStatus
  detail: Nullable<string>
  turnCount: Nullable<number>
  turnKind: Nullable<ChatMessageRunMarkerTurnKind>
  goalMode?: boolean
  workspaceCheckpointDiff?: ChatMessageWorkspaceCheckpointDiff
  timestamp: number
}

export interface ChatRuntimeContextUsageEstimate {
  turn: Nullable<number>
  model: string
  estimatedTokens: number
  estimatedChars: number
  contextWindow: number
  usableContextWindow: number
  reservedOutputTokens: number
  tokenPercent: number
  payloadPercent: number
  percent: number
  source: ChatRuntimeContextUsageEstimateSource
  pressureKind: StreamContextUsagePressureKind
  ledger: StreamContextUsageLedgerEntry[]
  zoneDiagnostics?: StreamContextUsageZoneDiagnostic[]
  reclaimAttempts?: number
  requestFingerprint?: unknown
  attentionTrace?: StreamContextAttentionTraceEntry[]
  attentionReplayRecord?: unknown
  timestamp: number
}

export type ChatContextCompactionUiStatus =
  | 'idle'
  | 'auto-armed'
  | 'pending-after-run'
  | 'compacting'
  | 'completed'
  | 'failed'

export interface ChatRuntimeContextCompactionState {
  status: ChatContextCompactionUiStatus
  trigger?: LooseOptional<ChatContextCompactionTrigger>
  requestedAt: Nullable<number>
  startedAt: Nullable<number>
  finishedAt: Nullable<number>
  error: Nullable<string>
}

export interface StickyDockWorkspaceAutoApprovalItem {
  kind: 'workspace-auto-approval'
  id: string
  createdAt: number
  notice: WorkspaceAutoApprovalNotice
}

export interface StickyDockPlanUpdateItem {
  kind: 'plan-update'
  id: string
  createdAt: number
  summary: string
}

export interface StickyDockUserActionCardItem {
  kind: 'user-action-card'
  id: string
  createdAt: number
  card: UserActionCard
}

export type StickyDockItem =
  | StickyDockWorkspaceAutoApprovalItem
  | StickyDockPlanUpdateItem
  | StickyDockUserActionCardItem

export interface ChatRuntimeState {
  status: ChatRunStatus
  teamPhase: Nullable<TeamExecutionPhase>
  activeTurn: Nullable<number>
  completedTurns: number
  isContextCompacting: boolean
  contextCompaction: ChatRuntimeContextCompactionState
  lastContextCompactionAt: Nullable<number>
  lastContextUsageEstimate: Nullable<ChatRuntimeContextUsageEstimate>
  usageTelemetry: StreamUsageTelemetryPayload[]
  evidenceLedger: ChatContextEvidenceRecord[]
  lastError: Nullable<string>
  connectionRetryAttempt: Nullable<number>
  connectionRetryMaxAttempts: Nullable<number>
  connectionRetryMessage: Nullable<string>
  lastRunStartedAt: Nullable<number>
  lastRunFinishedAt: Nullable<number>
  awaitingConfirmationExecutionId: Nullable<string>
  awaitingConfirmationMessage: Nullable<string>
  awaitingConfirmationUserActionCards: UserActionCard[]
  awaitingInputExecutionId: Nullable<string>
  awaitingInputQuestion: Nullable<string>
  /**
   * 会话顶栏提醒队列（工作区全局批准、计划更新等），不进入消息流。
   */
  stickyDockItems: StickyDockItem[]
}

export type ChatTraceEventKind =
  | 'run-start'
  | 'turn-context'
  | 'context-compaction'
  | 'turn-start'
  | 'turn-end'
  | 'reconnecting'
  | 'tool-start'
  | 'tool-finish'
  | 'done'
  | 'aborted'
  | 'error'
  | 'awaiting-confirmation'
  | 'awaiting-input'

export interface ChatTraceEvent {
  id: string
  kind: ChatTraceEventKind
  timestamp: number
  turn?: number
  summary?: string
  toolCallId?: string
  toolName?: string
  args?: Record<string, any>
  result?: any
  resultStoredInWorkspace?: boolean
  error?: string
  evidence?: ChatContextEvidenceRecord[]
}

export interface ChatTurnContextSnapshot {
  id: string
  timestamp: number
  turn: number
  roleId: Nullable<StreamTurnContextPayload['roleId']>
  roleLabel: Nullable<string>
  roleDescription: Nullable<string>
  workflowType: Nullable<StreamTurnContextPayload['workflowType']>
  roleExpectedOutput: Nullable<StreamTurnContextPayload['roleExpectedOutput']>
  roleSkillMarkdown: Nullable<string>
  roleRouteNote: Nullable<string>
  roleRuntimeModel: StreamTurnContextPayload['roleRuntimeModel']
  systemPrompt: string
  devEnvironmentContext: StreamTurnContextPayload['devEnvironmentContext']
  stableCutoff: number
  promptSegments: StreamTurnContextPayload['promptSegments']
  skippedPromptSegments: StreamTurnContextPayload['skippedPromptSegments']
  recalledMemories: StreamTurnContextPayload['recalledMemories']
  messages: StreamTurnContextPayload['messages']
  allowedTools: string[]
  enabledToolCategories: StreamTurnContextPayload['enabledToolCategories']
  toolSchemaTelemetry?: StreamTurnContextPayload['toolSchemaTelemetry']
  runProfileTelemetry?: StreamTurnContextPayload['runProfileTelemetry']
  toolAllocatorTelemetry?: StreamTurnContextPayload['toolAllocatorTelemetry']
  turnPlanningTelemetry?: StreamTurnContextPayload['turnPlanningTelemetry']
  clientRequest: Nullable<SerializedMessage[]>
  assistantResponse: Nullable<StreamAssistantRawPayload['content']>
}

export interface ChatWorkerThread {
  threadId: string
  activationId?: string
  taskId: Nullable<string>
  nodeId: Nullable<string>
  title: string
  agentName: Nullable<string>
  roleId: Nullable<StreamWorkerThreadPayload['roleId']>
  phase: Nullable<StreamWorkerThreadPayload['phase']>
  status: Nullable<StreamWorkerThreadPayload['status']>
  workspaceTarget: Nullable<StreamWorkerThreadPayload['workspaceTarget']>
  dag: Nullable<StreamWorkerThreadPayload['dag']>
  subagentType: Nullable<string>
  mode: Nullable<StreamWorkerThreadPayload['mode']>
  model: Nullable<string>
  startedAt: number
  updatedAt: number
  input: Nullable<string>
  output: Nullable<string>
  summary: Nullable<string>
  error: Nullable<string>
  messages: ChatMessage[]
}

export type ChatWorkspaceCrewRunStatus =
  | 'idle'
  | 'running'
  | 'blocked'
  | 'awaiting-input'
  | 'suspended'
  | 'interrupted'
  | 'completed'
  | 'failed'

export type ChatWorkspaceCrewEnvelopeStatus =
  | 'accepted'
  | 'running'
  | 'completed'
  | 'failed'
  | 'timeout'
  | 'rejected'
  | 'cancelled'

export interface ChatWorkspaceCrewArtifactRef {
  artifactId: string
  kind: string
  label: string
  ref: string
}

export interface ChatWorkspaceCrewAgentRunRecord {
  runId: string
  parentCrewSessionId: string
  instanceId: string
  laneSourceSessionId: string
  runKind: 'principal' | 'background'
  spaceKind: WorkspaceSpaceKind
  workspaceRoot: Nullable<string>
  title: string
  runStatus: ChatWorkspaceCrewRunStatus
  lastEnvelopeStatus: Nullable<ChatWorkspaceCrewEnvelopeStatus>
  createdAt: number
  updatedAt: number
  transcriptRef: string
  debugRef: string
  artifactRefs: ChatWorkspaceCrewArtifactRef[]
}

/**
 * 线性回退检查点（轻量、按边界而非快照消息）。
 *
 * 不复制 transcript：`messageCount` / `cutoffTimestamp` 记录捕获时的边界。回退时会破坏式裁剪未来
 * 消息与运行上下文；`workspaceSnapshot` 对应多根 git 影子快照（roots 为空时退化为仅对话回退）。
 */
export interface ConversationCheckpoint {
  id: string
  label: string
  createdAt: number
  /** 捕获时 messages 的长度（还原视图时 = messages.slice(0, messageCount)）。 */
  messageCount: number
  /** 捕获边界时间戳，用于按时间过滤 trace / turnContexts。 */
  cutoffTimestamp: number
  /** 多根工作区文件快照（每个 git 根一个影子提交；空 = 仅对话）。 */
  workspaceSnapshot: WorkspaceCheckpointSnapshot
  /** 工作区是否支持文件级还原（false 表示仅对话回退）。 */
  workspaceSupported: boolean
}

export interface ConversationCheckpointTimeline {
  checkpoints: ConversationCheckpoint[]
  /** 旧版非破坏式游标字段；线性回退不使用，运行时始终归一为 null。 */
  activeCheckpointId: Nullable<string>
}

export interface ChatMessagePaging {
  /** 当前 messages[] 在全量数组中的起始下标（messages[loadedFromIndex..] 已在内存） */
  loadedFromIndex: number
  /** 全量消息数 */
  totalCount: number
}

/**
 * 旧版非破坏式回退头部快照。新运行时不创建该结构，字段仅为旧磁盘数据清理/兼容保留。
 */
export interface ChatSessionHeadSnapshot {
  messages: ChatMessage[]
  messagePaging?: LooseOptional<ChatMessagePaging>
  messageRunMarkers: ChatMessageRunMarker[]
  trace: ChatTraceEvent[]
  turnContexts: ChatTurnContextSnapshot[]
  /** 旧头部多根工作区快照，用于加载旧数据后清理底层 git ref。 */
  workspaceSnapshot: WorkspaceCheckpointSnapshot
  /** 头部工作区快照的检查点 id（回到头部后据此清理底层 git ref）。 */
  workspaceCheckpointId: Nullable<string>
}

/**
 * 旧版会话分支状态。新运行时不再创建分支；字段仅为旧磁盘数据清理/兼容保留。
 */
export interface ConversationBranchState {
  messages: ChatMessage[]
  messagePaging?: LooseOptional<ChatMessagePaging>
  messageRunMarkers: ChatMessageRunMarker[]
  trace: ChatTraceEvent[]
  turnContexts: ChatTurnContextSnapshot[]
  checkpoints: ConversationCheckpointTimeline
  headSnapshot: Nullable<ChatSessionHeadSnapshot>
  /** 旧分支 tip 的多根工作区快照，用于加载旧数据后清理底层 git ref。 */
  workspaceSnapshot: WorkspaceCheckpointSnapshot
  /** 分支 tip 工作区快照的检查点 id（删除分支时据此清理底层 git ref）。 */
  workspaceCheckpointId: Nullable<string>
}

export interface ConversationBranch {
  id: string
  name: string
  /** 旧版派生来源（新运行时不再创建分支）。 */
  parentBranchId: Nullable<string>
  /** 旧版分叉检查点（新运行时不再创建分支）。 */
  forkedFromCheckpointId: Nullable<string>
  createdAt: number
  updatedAt: number
  /**
   * @deprecated 已弃用：分支隔离改为「原地多根影子快照」，不再使用 worktree。
   * 字段保留仅为持久化兼容（始终为 null）。
   */
  worktreePath: Nullable<string>
  /** 旧版分支状态；新运行时归一为空数组，不再暴露可切换分支。 */
  state: Nullable<ConversationBranchState>
}

export interface ChatWorkspaceContext {
  id: string
  /**
   * 所属 folder id（迁移期可选）。终态：每个 workspaceContext 即一个工作区固定的 Session，
   * 隶属于一个 ChatFolder；workspace（space/rootPath/browserSiteUrl）创建即固定。
   */
  folderId?: string
  title: string
  space: WorkspaceSpaceKind
  rootPath: Nullable<string>
  browserSiteUrl: Nullable<string>
  goalMode: boolean
  /** 纯聊天模式，与 space 正交：任意工作区都可独立开关，不再由 space===System 派生。 */
  pureChatMode: boolean
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
  workspaceVersion: number
  createdAt: number
  updatedAt: number
  messages: ChatMessage[]
  messageRunMarkers: ChatMessageRunMarker[]
  isStreaming: boolean
  runtime: ChatRuntimeState
  contextView: Nullable<ChatSessionContextView>
  contextViewStore: ChatSessionContextViewStore
  trace: ChatTraceEvent[]
  turnContexts: ChatTurnContextSnapshot[]
  debugNetworkTrace: DebugNetworkEntry[]
  debugIpcTrace: DebugIpcTapEvent[]
  executionGraph: Nullable<StreamExecutionGraphPayload>
  workerThreads: ChatWorkerThread[]
  /** Crew workspace 后台 lane 的薄投影；完整 transcript/debug 仍通过 ref 指向既有存储。 */
  crewAgentRuns: ChatWorkspaceCrewAgentRunRecord[]
  /** 当前 workspace context 内的线性回退检查点。 */
  checkpoints: ConversationCheckpointTimeline
  /** 旧版头部快照字段；新运行时保持 null。 */
  headSnapshot: Nullable<ChatSessionHeadSnapshot>
  /** 旧版会话分支字段；新运行时保持空数组。 */
  branches: ConversationBranch[]
  /** 线性主线 id，仍用于持久化 timeline key 与分页加载。 */
  activeBranchId: string
  workspaceSourceRoot: Nullable<string>
  messagePaging: LooseOptional<ChatMessagePaging>
}

export interface ChatSession {
  id: string
  kind: ChatSessionKind
  title: string
  titleManuallyEdited: boolean
  createdAt: number
  updatedAt: number
  goalMode: boolean
  space: WorkspaceSpaceKind
  pureChatMode: boolean
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
  /** 当前 active workspace context 的 project root 兼容投影。 */
  projectRef: Nullable<string>
  workspaceVersion: number
  activeWorkspaceContextId: string
  workspaceContexts: ChatWorkspaceContext[]
  messages: ChatMessage[]
  messageRunMarkers: ChatMessageRunMarker[]
  isStreaming: boolean
  runtime: ChatRuntimeState
  contextView: Nullable<ChatSessionContextView>
  contextViewStore: ChatSessionContextViewStore
  trace: ChatTraceEvent[]
  turnContexts: ChatTurnContextSnapshot[]
  debugNetworkTrace: DebugNetworkEntry[]
  debugIpcTrace: DebugIpcTapEvent[]
  executionGraph: Nullable<StreamExecutionGraphPayload>
  workerThreads: ChatWorkerThread[]
  /** Crew workspace 后台 lane 的薄投影；完整 transcript/debug 仍通过 ref 指向既有存储。 */
  crewAgentRuns: ChatWorkspaceCrewAgentRunRecord[]
  /** 会话级线性回退检查点。 */
  checkpoints: ConversationCheckpointTimeline
  /** 旧版头部快照字段；新运行时保持 null。 */
  headSnapshot: Nullable<ChatSessionHeadSnapshot>
  /** 旧版会话分支字段；新运行时保持空数组。 */
  branches: ConversationBranch[]
  /** 线性主线 id，仍用于持久化 timeline key 与分页加载。 */
  activeBranchId: string
  /**
   * 标志位：首个捕获到至少一个 git 根时记录其一（任意一个 git 根路径），表示该会话支持文件级回退。
   * null = 尚未捕获或纯非 git 根会话（回退退化为仅对话）。
   */
  workspaceSourceRoot: Nullable<string>
  /**
   * 存在则表示该 session 的消息仅被部分加载，尚有更老的内容在磁盘上等待加载。
   * null 表示全量加载完毕。
   */
  messagePaging: LooseOptional<ChatMessagePaging>
}

/**
 * Folder（用户语义的「目录」/一段对话）：旧 ChatSession 容器收缩成的轻量分组。
 * 成员是各自工作区固定的 ChatSession（由 ChatWorkspaceContext 提升而来）。
 * 迁移期：先引入类型，逐阶段把 workspaceContexts 迁到 folder.memberSessionIds。
 */
export interface ChatFolder {
  id: string
  kind: ChatSessionKind
  title: string
  titleManuallyEdited: boolean
  createdAt: number
  updatedAt: number
  /** 成员会话 id（每个成员一个固定工作区）。 */
  memberSessionIds: string[]
  /** 当前活跃成员会话 id（侧边栏折叠态 + 右侧切换器共用）。 */
  activeMemberSessionId: string
}

export interface ChatState {
  sessions: ChatSession[]
  activeSessionId: string
}

export interface ChatComposerSubmission {
  displayText: string
  summary: string
  attachments: ChatAttachmentMeta[]
  browserElementSelections?: BrowserElementSelection[]
  serialized: SerializedMessage
  isGuidance?: boolean
  promptFeatures?: ChatPromptFeatureId[]
  orchestratorMode?: CodingOrchestratorMode
  runProfile?: RunProfileSelectionId
  /** Composer 思考力度 5 档（off/low/medium/high/ultra）；映射到 chat:send 的 reasoningLevel。 */
  thinkingDepth?: ReasoningLevel
  selectedSkillIds?: string[]
  goalMode?: boolean
  space?: WorkspaceSpaceKind
  pureChatMode?: boolean
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  developerContext?: LooseOptional<AgentDeveloperContext>
}

export interface QueuedChatSubmission {
  id: string
  sessionId: string
  workspaceContextId: string
  message: ChatMessage
  submission: ChatComposerSubmission
}

export interface PersistedChatState {
  version: 2
  sessions: StoredChatSession[]
  activeSessionId: string
}

export type StoredChatSession = Omit<
  ChatSession,
  | 'kind'
  | 'titleManuallyEdited'
  | 'turnContexts'
  | 'executionGraph'
  | 'workerThreads'
  | 'goalMode'
  | 'pureChatMode'
> & {
  kind?: ChatSessionKind
  titleManuallyEdited?: boolean
  /** @deprecated 旧版持久化的运行策略字段；当前会话改由 `runProfile` 推导。 */
  thinkingDepth?: ThinkingDepth
  /** @deprecated 旧版持久化的工具参数配置字段；当前会话改由 `runProfile` 推导。 */
  toolSurfaceProfile?: ToolSurfaceProfileId
  goalMode?: boolean
  pureChatMode?: boolean
  turnContexts?: ChatTurnContextSnapshot[]
  debugNetworkTrace?: DebugNetworkEntry[]
  debugIpcTrace?: DebugIpcTapEvent[]
  workerThreads?: ChatWorkerThread[]
  crewAgentRuns?: ChatWorkspaceCrewAgentRunRecord[]
}
