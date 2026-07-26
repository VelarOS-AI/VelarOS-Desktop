import type { BrowserElementSelection } from '@velaros-ai/browser-core/contracts'
import type { AgentDeveloperContext, AgentSurfaceId, ChatAttachmentMeta, ChatContextCompactionTrigger, ChatContextEvidenceRecord, ChatPromptFeatureId, ChatSessionContextView, ChatSessionContextViewStore, ChatSuggestionItem, RunProfileSelectionId, SerializedMessage, StreamAssistantRawPayload, StreamContextAttentionTraceEntry, StreamContextUsageEstimateSource, StreamContextUsageLedgerEntry, StreamContextUsagePressureKind, StreamContextUsageZoneDiagnostic, StreamExecutionGraphPayload, StreamTurnContextPayload, StreamUsageTelemetryPayload, StreamWorkerThreadPayload, ToolSurfaceProfileId, UserActionCard } from '@velaros-ai/core/types'
import type { ReasoningLevel, TeamExecutionPhase, ThinkingDepth } from '@velaros-ai/core/types'
import type { ChatProviderId } from '@velaros-ai/model-runtime/contracts'

import type {
  WorkspaceCheckpointDiffFailure,
  WorkspaceCheckpointFileDiff,
  WorkspaceCheckpointSnapshot,
} from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type {
  ProductConversationMessage,
  ProductConversationWorkspaceAutoApprovalNotice,
} from '@shared/conversation/ProductConversation'
import type { DebugIpcTapEvent, DebugNetworkEntry } from '@hooks/debug/debugTraceTypes'

export type ChatMessage = ProductConversationMessage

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
export type ChatSessionKind = 'chat'
export interface ChatFolderSurfaceScope {
  /** 产品表面 id；Desktop 不再枚举 Workbench。 */
  surface: string
  /** 表面拥有的不透明资源标识；项目表面当前使用规范化项目根目录。 */
  resourceId?: string
  metadata?: Record<string, unknown>
}
export type ChatRuntimeContextUsageEstimateSource =
  StreamContextUsageEstimateSource | 'context-view-compaction'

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
  /** 模型真实窗口(未经治理钳制);旧落盘估算可能缺失,消费方回落 contextWindow。 */
  modelContextWindow?: number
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
  'idle' | 'auto-armed' | 'pending-after-run' | 'compacting' | 'completed' | 'failed'

export interface ChatRuntimeContextCompactionState {
  status: ChatContextCompactionUiStatus
  trigger?: LooseOptional<ChatContextCompactionTrigger>
  requestedAt: Nullable<number>
  startedAt: Nullable<number>
  finishedAt: Nullable<number>
  error: Nullable<string>
}

export type ChatHandoffSuggestionStatus = 'idle' | 'armed' | 'snoozed' | 'handed-off'

/**
 * 会话转交建议运行态：跟踪压缩降级信号并驱动「建议开新会话续跑」卡片。
 * - compactionGenerations：本会话累计完成的压缩代数（不受视图存储裁剪影响）。
 * - lastCompactionSourceCount / runwaySamples：相邻两代压缩之间新增的消息量样本，判断压缩是否变频繁。
 * - snoozedAt*：用户拒绝时的代数/消息位点，供冷却重播判定。
 * - armedCardId：当前布防中的卡片 id（去重、解析用）。
 * - handedOffToFolderId：已转交时的新会话 folder id。
 */
export interface ChatSessionHandoffSuggestionState {
  status: ChatHandoffSuggestionStatus
  compactionGenerations: number
  lastCompactionSourceCount: Nullable<number>
  /**
   * 最近一代压缩产物自身的 estimatedAfter 百分比（治理窗口口径）——"压不下去"的结构性信号。
   * 瞬时 lastContextUsageEstimate 会被注意力路由/回收阶梯持续泄压，测不出会话真实累积负担。
   */
  lastCompactionAfterPercent: Nullable<number>
  runwaySamples: number[]
  snoozedAtGenerations: Nullable<number>
  snoozedAtMessageCount: Nullable<number>
  armedCardId: Nullable<string>
  handedOffToFolderId: Nullable<string>
  updatedAt: number
}

/**
 * 当前会话最后一轮“下一步建议”的持久化缓存。
 * cacheKey 同时绑定完成轮次、语言和模型配置；任一上下文变化都会触发重新生成。
 */
export interface ChatSessionNextStepSuggestionCache {
  cacheKey: string
  suggestions: ChatSuggestionItem[]
  generatedAt: number
}

export interface StickyDockWorkspaceAutoApprovalItem {
  kind: 'workspace-auto-approval'
  id: string
  createdAt: number
  notice: ProductConversationWorkspaceAutoApprovalNotice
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
  StickyDockWorkspaceAutoApprovalItem | StickyDockPlanUpdateItem | StickyDockUserActionCardItem

export interface ChatRuntimeState {
  status: ChatRunStatus
  teamPhase: Nullable<TeamExecutionPhase>
  activeTurn: Nullable<number>
  completedTurns: number
  isContextCompacting: boolean
  contextCompaction: ChatRuntimeContextCompactionState
  handoffSuggestion: ChatSessionHandoffSuggestionState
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
  activeSkillMarkdown: Nullable<string>
  roleRouteNote: Nullable<string>
  roleRuntimeModel: StreamTurnContextPayload['roleRuntimeModel']
  systemPrompt: string
  devEnvironmentContext: StreamTurnContextPayload['devEnvironmentContext']
  stableCutoff: number
  promptSegments: StreamTurnContextPayload['promptSegments']
  skippedPromptSegments: StreamTurnContextPayload['skippedPromptSegments']
  recalledMemories: StreamTurnContextPayload['capabilityContextAudit']
  messages: StreamTurnContextPayload['messages']
  allowedTools: string[]
  enabledToolCategories: StreamTurnContextPayload['enabledToolCategories']
  contextPhaseTelemetry: StreamTurnContextPayload['contextPhaseTelemetry']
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
  workspaceTarget: Nullable<ChatWorkerThreadWorkspaceTarget>
  dag: Nullable<StreamWorkerThreadPayload['dag']>
  subagentType: Nullable<string>
  customAgentName: Nullable<string>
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

/**
 * Core 只传递不透明 capabilityTarget；Desktop 在入站边界把它投影成自身工作区展示目标。
 * conversation-ui 再从该 Desktop DTO 获取封闭的展示联合，不反向拥有 Core capability 语义。
 */
export interface ChatWorkerThreadWorkspaceTarget {
  kind: 'session' | 'project' | 'browser-site' | 'system'
  rootPath?: LooseOptional<string>
  browserUrl?: LooseOptional<string>
  browserSessionId?: LooseOptional<string>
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
  'accepted' | 'running' | 'completed' | 'failed' | 'timeout' | 'rejected' | 'cancelled'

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

/**
 * ChatSession：工作区固定的「会话」（由旧 ChatWorkspaceContext 提升为一等公民）。
 * 隶属于一个 ChatFolder（folderId）；workspace 身份创建即固定。项目成员可先以 rootPath=null
 * 创建，并在首次选择目录时完成一次性绑定；绑定后的 rootPath 不再改写。
 * state.sessions 是所有成员会话的扁平表；分组由 ChatFolder.memberSessionIds 表达。
 */
export interface ChatSession {
  id: string
  /** 所属 folder id（= 容器/目录 id）。 */
  folderId: string
  /** 从所属 folder 反范式下来的会话类型（chat/dev）；folder 内成员一致、创建即固定。 */
  kind: ChatSessionKind
  title: string
  /** 所属 folder 的侧边栏置顶状态，持久化在成员会话上用于启动恢复。 */
  isPinned: boolean
  /** 当前成员在所属 folder 内的置顶状态；只影响 folder 内部成员排序。 */
  isMemberPinned: boolean
  /** 所属 folder 的侧边栏手动排序序号；null 表示回退到 createdAt 排序。 */
  sidebarOrder: Nullable<number>
  space: WorkspaceSpaceKind
  rootPath: Nullable<string>
  browserSiteUrl: Nullable<string>
  goalMode: boolean
  /**
   * 会话执行模式粘性：上次发送实际生效的 prompt features（plan/proposal 等）。
   * hook send 省略 config.promptFeatures 时回落到它，兑现「省略字段回落 session 默认」契约；
   * 宿主自动关停（如方案批准）会同步剥除，保证一次性退出语义。
   */
  promptFeatures: ChatPromptFeatureId[]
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
  /** 最后一轮下一步建议；随 session manifest 落盘，重新打开会话时直接恢复。 */
  nextStepSuggestionCache: Nullable<ChatSessionNextStepSuggestionCache>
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

/** 过渡别名：旧 ChatWorkspaceContext 即新 ChatSession（成员会话）。逐簇迁移完后移除。 */
export type ChatWorkspaceContext = ChatSession

/**
 * Folder（用户语义的「目录」/一段对话）：旧 ChatSession 容器收缩成的轻量分组。
 * 成员是各自工作区固定的 ChatSession；分组由 memberSessionIds 表达，活跃成员 activeMemberSessionId。
 */
export interface ChatFolder {
  id: string
  kind: ChatSessionKind
  title: string
  titleManuallyEdited: boolean
  /** 侧边栏置顶状态。 */
  isPinned: boolean
  /** 侧边栏手动排序序号；null 表示回退到 createdAt 排序。 */
  sidebarOrder: Nullable<number>
  /** 归档时间；归档只隐藏 folder，不删除成员会话及其磁盘状态。 */
  archivedAt: Nullable<number>
  /** 单独归档的工作区成员；保留成员关系以便原位恢复。 */
  archivedMembers: Array<{
    memberSessionId: string
    archivedAt: number
  }>
  /** null = 普通聊天；非空 = 特定产品 surface 私有会话，不进入普通聊天列表。 */
  surfaceScope: Nullable<ChatFolderSurfaceScope>
  createdAt: number
  updatedAt: number
  /** 成员会话 id（每个成员一个固定工作区）。 */
  memberSessionIds: string[]
  /** 当前活跃成员会话 id（侧边栏折叠态 + 右侧切换器共用）。 */
  activeMemberSessionId: string
}

export interface ChatState {
  /** 目录（旧 ChatSession 容器）。 */
  folders: ChatFolder[]
  /** 所有成员会话的扁平表（每个会话工作区固定）。 */
  sessions: ChatSession[]
  /** 普通聊天页当前活跃 folder；私有 surface 不能写入这里。 */
  activeFolderId: string
  /** 私有 surface 当前活跃 folder，key 由 surface + projectRoot 组成。 */
  surfaceActiveFolderIds?: Record<string, string>
}

export interface ChatComposerSubmission {
  displayText: string
  summary: string
  attachments: ChatAttachmentMeta[]
  browserElementSelections?: BrowserElementSelection[]
  serialized: SerializedMessage
  isGuidance?: boolean
  promptFeatures?: ChatPromptFeatureId[]
  runProfile?: RunProfileSelectionId
  /** Composer 思考力度 5 档（off/low/medium/high/ultra）；映射到 chat:send 的 reasoningLevel。 */
  thinkingDepth?: ReasoningLevel
  selectedSkillIds?: string[]
  goalMode?: boolean
  space?: WorkspaceSpaceKind
  pureChatMode?: boolean
  /** 嵌入式 Agent 表面按请求覆盖项目根目录。 */
  workspaceRootOverride?: LooseOptional<string>
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  developerContext?: LooseOptional<AgentDeveloperContext>
  /** 用户在 composer 删掉的环境 delta id；冻结时排除且 cursor 越过（不再重现）。 */
  dismissedTurnContextDeltaIds?: string[]
}

export interface QueuedChatSubmission {
  id: string
  sessionId: string
  message: ChatMessage
  submission: ChatComposerSubmission
}

export type StoredChatSession = Omit<
  ChatSession,
  | 'kind'
  | 'titleManuallyEdited'
  | 'turnContexts'
  | 'executionGraph'
  | 'workerThreads'
  | 'goalMode'
  | 'promptFeatures'
  | 'pureChatMode'
  | 'isPinned'
  | 'isMemberPinned'
  | 'sidebarOrder'
> & {
  kind?: ChatSessionKind
  titleManuallyEdited?: boolean
  /** @deprecated folder 级元数据已收进 folders.json 注册表，成员不再落盘。 */
  isPinned?: boolean
  /** 成员级置顶：只影响所属 folder 内部排序，旧快照缺省为 false。 */
  isMemberPinned?: boolean
  /** @deprecated folder 级元数据已收进 folders.json 注册表，成员不再落盘。 */
  sidebarOrder?: LooseOptional<number>
  /** @deprecated 旧版持久化的运行策略字段；当前会话改由 `runProfile` 推导。 */
  thinkingDepth?: ThinkingDepth
  /** @deprecated 旧版持久化的工具参数配置字段；当前会话改由 `runProfile` 推导。 */
  toolSurfaceProfile?: ToolSurfaceProfileId
  goalMode?: boolean
  promptFeatures?: ChatPromptFeatureId[]
  pureChatMode?: boolean
  turnContexts?: ChatTurnContextSnapshot[]
  debugNetworkTrace?: DebugNetworkEntry[]
  debugIpcTrace?: DebugIpcTapEvent[]
  workerThreads?: ChatWorkerThread[]
  crewAgentRuns?: ChatWorkspaceCrewAgentRunRecord[]
}
