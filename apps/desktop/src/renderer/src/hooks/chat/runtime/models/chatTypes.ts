import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  ChatAttachmentMeta,
  ChatFolderRegistryEntry,
  ChatPromptFeatureId,
  ChatSessionContextView,
  ChatSessionContextViewStore,
  ChatSuggestionItem,
  ConfirmationRequestDetail,
  RunProfileSelectionId,
  SerializedMessage,
  StreamAssistantRawPayload,
  StreamContextGovernanceState,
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
} from '@velaros-ai/agent/protocol'
import type {
  ExecutionModeId,
  ReasoningLevel,
  TeamExecutionPhase,
  ThinkingDepth,
} from '@velaros-ai/agent/protocol'
import type { BrowserElementSelection } from '@velaros-ai/browser/core/contracts'
import type { ChatProviderId } from '@velaros-ai/model/contracts'

import type {
  AgentEngineTurnOverrides,
  ProjectCheckpointDiffFailure,
  ProjectCheckpointFileDiff,
  ProjectCheckpointSnapshot,
} from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type {
  ProductConversationMessage,
  ProductConversationProjectAutoApprovalNotice,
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
export type ChatFolderExecutionBinding = NonNullable<ChatFolderRegistryEntry['executionBinding']>
/** 一条成员级执行体绑定（工作区 → 外部 agent）。 */
export type ChatFolderMemberExecutionBinding = NonNullable<
  ChatFolderRegistryEntry['memberExecutionBindings']
>[number]
export type ChatRuntimeContextUsageEstimateSource =
  StreamContextUsageEstimateSource | 'context-view-compaction'

export interface ChatMessageProjectCheckpointDiff {
  capturedAt: number
  changes: ProjectCheckpointFileDiff[]
  failedRoots: ProjectCheckpointDiffFailure[]
  error: Nullable<string>
}

export interface ChatMessageRunMarker {
  messageId: string
  status: ChatMessageRunMarkerStatus
  detail: Nullable<string>
  turnCount: Nullable<number>
  turnKind: Nullable<ChatMessageRunMarkerTurnKind>
  goalMode?: boolean
  workspaceCheckpointDiff?: ChatMessageProjectCheckpointDiff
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
  requestFingerprint?: unknown
  /**
   * 治理状态投影(上下文治理 v2):main 进程的治理器是唯一权威,这里是它推给渲染层的**只读**投影。
   *
   * 渲染层因此不再自己判断"该压了吗/该转交了吗"——v1 把 80% 水位监视放在 React effect 里的
   * 那条路已随治理回内核一并下线。转交卡的布防信号就是 `governance.handoffArmed`。
   * 编译器未持有治理会话时缺席(而非伪造 armed:false):布防看门必须能分清"没信号"和"说别布防"。
   */
  governance?: LooseOptional<StreamContextGovernanceState>
  timestamp: number
}

export type ChatHandoffSuggestionStatus = 'idle' | 'armed' | 'snoozed' | 'handed-off'

/**
 * 会话转交建议运行态：跟踪治理器的转交信号并驱动「建议开新会话续跑」卡片。
 *
 * - governanceEpoch：最近见到的治理 epoch 代数（= 缓存被重建过几次），main 进程治理器权威。
 *   v1 的 compactionGenerations / runwaySamples / lastCompactionAfterPercent 一族随渲染层
 *   水位采样一并下线——判据现在整条来自流事件的 `governance`。
 * - snoozedAt*：用户拒绝时的 epoch 代数/消息位点，供冷却重弹判定。
 * - armedCardId：当前布防中的卡片 id（去重、解析用）。
 * - handedOffToFolderId：已转交时的新会话 folder id。
 */
export interface ChatSessionHandoffSuggestionState {
  status: ChatHandoffSuggestionStatus
  governanceEpoch: number
  snoozedAtEpoch: Nullable<number>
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

interface StickyDockProjectAutoApprovalItem {
  kind: 'project-auto-approval'
  id: string
  createdAt: number
  notice: ProductConversationProjectAutoApprovalNotice
}

export interface StickyDockUserActionCardItem {
  kind: 'user-action-card'
  id: string
  createdAt: number
  card: UserActionCard
}

/**
 * 会话转交建议卡——**渲染层自有卡**，不是模型产出。
 *
 * 与 `user-action-card` 分成两个 kind 的理由是身份：转交卡的"批准"会去建一个新会话。
 * 上一版两者共用 `user-action-card`，靠 `id.startsWith('handoff-suggestion:')` 把它认出来，
 * 于是"叫什么"决定了"是什么"——模型产出一张同前缀 id 的卡就能触发建会话。
 */
interface StickyDockHandoffSuggestionItem {
  kind: 'handoff-suggestion'
  id: string
  createdAt: number
  card: UserActionCard
}

export type StickyDockItem =
  | StickyDockProjectAutoApprovalItem
  | StickyDockUserActionCardItem
  | StickyDockHandoffSuggestionItem

export interface ChatRuntimeState {
  status: ChatRunStatus
  teamPhase: Nullable<TeamExecutionPhase>
  activeTurn: Nullable<number>
  completedTurns: number
  handoffSuggestion: ChatSessionHandoffSuggestionState
  /** 上下文治理投影的唯一落点:占用率/压缩代数/转交布防都读 `governance` 子对象。 */
  lastContextUsageEstimate: Nullable<ChatRuntimeContextUsageEstimate>
  usageTelemetry: StreamUsageTelemetryPayload[]
  lastError: Nullable<string>
  connectionRetryAttempt: Nullable<number>
  connectionRetryMaxAttempts: Nullable<number>
  connectionRetryMessage: Nullable<string>
  lastRunStartedAt: Nullable<number>
  lastRunFinishedAt: Nullable<number>
  awaitingConfirmationExecutionId: Nullable<string>
  /** 兜底散文：结构化信封缺席（旧存档 / 模型自由撰写）时确认卡渲染它。 */
  awaitingConfirmationMessage: Nullable<string>
  /** 确认请求的结构化信封（单源）；渲染层按 kind 分发，缺席才回落散文。 */
  awaitingConfirmationDetail: Nullable<ConfirmationRequestDetail>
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
  /**
   * **会随运行推进的**回合边界：捕获时 = 该轮用户消息的下标，run 结束时被
   * `advanceLatestCheckpointToMessageBoundary` 推到该轮末尾。run 级文件 diff 按它定位。
   *
   * 回退选点**不能**用它——推进后「该轮开工前的快照」会被误判成属于下一轮，
   * 回退时按 `<= 目标下标` 过滤就会挑到上一轮的快照，把文件多退一轮。回退请用
   * `captureMessageCount`。
   */
  messageCount: number
  /**
   * 捕获瞬间 messages 的长度（= 该轮用户消息的绝对下标），**永不推进**。回退选点的唯一依据。
   *
   * 旧会话没有这个字段，读取时回落到 `messageCount`（对最新那个检查点会偏一轮，是已知的历史损耗）。
   */
  captureMessageCount?: number
  /** 捕获边界时间戳，用于按时间过滤 trace / turnContexts。 */
  cutoffTimestamp: number
  /** 多根工作区文件快照（每个 git 根一个影子提交；空 = 仅对话）。 */
  workspaceSnapshot: ProjectCheckpointSnapshot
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
  workspaceSnapshot: ProjectCheckpointSnapshot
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
  workspaceSnapshot: ProjectCheckpointSnapshot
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
  /**
   * 执行模式轴 · 目标模式（会话粘性）。
   *
   * 与 {@link ChatSession.planMode} 一起构成 renderer 侧的执行模式轴；出线（chat:send）与落盘
   * 时投影成内核的 `executionModes: ExecutionModeId[]`（规范形态），读入时反向折算。
   * renderer 保留两个布尔而不是直接存数组，是因为 `goalMode` 在渲染层有 100+ 个读取点，
   * 换成数组的收益全在类型整洁、风险全在回归——拆轴要解决的是「模式混在能力轴里」，不是这个。
   */
  goalMode: boolean
  /**
   * 执行模式轴 · 计划模式（会话粘性）。
   *
   * 2026-08-06 之前它是 `promptFeatures` 数组里的一个 id——于是任何只想改能力的写入
   * （hook send 只传 promptFeatures、能力目录归一剥除未登记 id）都会连模式一起改掉。
   */
  planMode: boolean
  /**
   * 会话能力粘性：上次发送实际生效的 prompt features（**只含能力**，执行模式已拆出去）。
   * hook send 省略 config.promptFeatures 时回落到它，兑现「省略字段回落 session 默认」契约；
   * 宿主自动关停会同步剥除，保证一次性退出语义。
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
  /**
   * folder 级执行体声明 —— **存量读取源**，新数据不再往这里写（2026-08-07 绑定下沉）。
   * null = 本 folder 没有这层历史绑定。判据与解析顺序见 `shared/chat/folderExecutionBinding`。
   */
  executionBinding: Nullable<ChatFolderExecutionBinding>
  /**
   * **成员级执行体绑定**：哪个工作区归哪个外部 agent 执行（写入面唯一权威）。
   *
   * folder 只是虚拟承载方，绑定是工作区自己的属性——所以同一个 folder 里可以 system /
   * project / browser / 外部 agent 并列。成员被挪到别的 folder 时这条记录必须**跟着走**
   * （见 `moveSidebarFolderMember`），否则挪一下就换了执行体。
   */
  memberExecutionBindings: ChatFolderMemberExecutionBinding[]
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
  /** 当前活跃 folder。 */
  activeFolderId: string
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
  /** 执行模式轴（缺席 = 回落会话粘性值）。 */
  goalMode?: boolean
  planMode?: boolean
  space?: WorkspaceSpaceKind
  pureChatMode?: boolean
  /** 嵌入式 Agent 表面按请求覆盖项目根目录。 */
  workspaceRootOverride?: LooseOptional<string>
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  developerContext?: LooseOptional<AgentDeveloperContext>
  /** 用户在 composer 删掉的环境 delta id；冻结时排除且 cursor 越过（不再重现）。 */
  dismissedTurnContextDeltaIds?: string[]
  /**
   * 外部引擎会话的本轮覆盖项（引擎自报的模型 / 推理档 / 语气）。
   *
   * 与 `runProfile` / `thinkingDepth` 是两根轴：那两格喂 Velar 执行链，这一格喂外部引擎，
   * 一条会话只有一边生效。合并成一格会让「界面显示的档」与「真实跑的档」不一致。
   */
  engineOverrides?: AgentEngineTurnOverrides
}

export interface QueuedChatSubmission {
  id: string
  sessionId: string
  message: ChatMessage
  submission: ChatComposerSubmission
}

export type StoredChatSession = Omit<
  ChatSession,
  | 'titleManuallyEdited'
  | 'turnContexts'
  | 'executionGraph'
  | 'workerThreads'
  | 'goalMode'
  | 'planMode'
  | 'promptFeatures'
  | 'pureChatMode'
  | 'isPinned'
  | 'isMemberPinned'
  | 'sidebarOrder'
> & {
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
  /** @deprecated 已并入 `executionModes`；旧快照仍只有这一格，读入时折算。 */
  goalMode?: boolean
  /** 执行模式轴的落盘规范形态（renderer 的 goalMode/planMode 两个布尔在序列化时投影成它）。 */
  executionModes?: ExecutionModeId[]
  promptFeatures?: ChatPromptFeatureId[]
  pureChatMode?: boolean
  turnContexts?: ChatTurnContextSnapshot[]
  debugNetworkTrace?: DebugNetworkEntry[]
  debugIpcTrace?: DebugIpcTapEvent[]
  workerThreads?: ChatWorkerThread[]
}
