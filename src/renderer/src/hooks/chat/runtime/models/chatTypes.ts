import type {
  AgentDeveloperContext,
  AgentExperienceMode,
  AgentSurfaceId,
  BrowserControlMode,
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
  SessionPermissionApprovalMode,
  StreamAssistantRawPayload,
  StreamExecutionGraphPayload,
  StreamTurnContextPayload,
  StreamUsageTelemetryPayload,
  StreamWorkerThreadPayload,
  ToolSurfaceProfileId,
  UserActionCard,
  WorkspaceAutoApprovalNotice,
} from '@shared/types'
import type { TeamExecutionPhase, ThinkingDepth } from '@shared/types'

export type ChatRunStatus =
  | 'idle'
  | 'running'
  | 'completed'
  | 'aborted'
  | 'failed'
  | 'max-steps'
  | 'awaiting-confirmation'
  | 'awaiting-input'

export type ChatMessageRunMarkerStatus = Exclude<ChatRunStatus, 'idle' | 'running'>
export type ChatMessageRunMarkerTurnKind = 'turn' | 'totalTurns'
export type ChatSessionKind = 'chat' | 'dev'

export interface ChatMessageRunMarker {
  messageId: string
  status: ChatMessageRunMarkerStatus
  detail: Nullable<string>
  turnCount: Nullable<number>
  turnKind: Nullable<ChatMessageRunMarkerTurnKind>
  timestamp: number
}

export interface ChatRuntimeContextUsageEstimate {
  model: string
  estimatedTokens: number
  estimatedChars: number
  contextWindow: number
  tokenPercent: number
  payloadPercent: number
  percent: number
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
  | 'max-steps'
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
  args?: Record<string, unknown>
  result?: unknown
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
  clientRequest: Nullable<SerializedMessage[]>
  assistantResponse: Nullable<StreamAssistantRawPayload['content']>
}

export interface ChatWorkerThread {
  threadId: string
  taskId: Nullable<string>
  nodeId: Nullable<string>
  title: string
  roleId: Nullable<StreamWorkerThreadPayload['roleId']>
  phase: Nullable<StreamWorkerThreadPayload['phase']>
  status: Nullable<StreamWorkerThreadPayload['status']>
  workspaceTarget: Nullable<StreamWorkerThreadPayload['workspaceTarget']>
  dag: Nullable<StreamWorkerThreadPayload['dag']>
  startedAt: number
  updatedAt: number
  output: Nullable<string>
  summary: Nullable<string>
  error: Nullable<string>
}

export interface ChatSession {
  id: string
  kind: ChatSessionKind
  title: string
  createdAt: number
  updatedAt: number
  agentExperienceMode: AgentExperienceMode
  thinkingDepth: ThinkingDepth
  toolSurfaceProfile: ToolSurfaceProfileId
  runProfile: RunProfileSelectionId
  permissionApprovalMode: SessionPermissionApprovalMode
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
  workspaceVersion: number
  messages: ChatMessage[]
  messageRunMarkers: ChatMessageRunMarker[]
  isStreaming: boolean
  runtime: ChatRuntimeState
  contextView: Nullable<ChatSessionContextView>
  contextViewStore: ChatSessionContextViewStore
  trace: ChatTraceEvent[]
  turnContexts: ChatTurnContextSnapshot[]
  executionGraph: Nullable<StreamExecutionGraphPayload>
  workerThreads: ChatWorkerThread[]
  /**
   * 存在则表示该 session 的消息仅被部分加载，尚有更老的内容在磁盘上等待加载。
   * null 表示全量加载完毕。
   */
  messagePaging: LooseOptional<{
    /** 当前 messages[]在全量数组中的起始下标（messages[loadedFromIndex..] 已在内存） */
    loadedFromIndex: number
    /** 全量消息数 */
    totalCount: number
  }>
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
  browserControlMode?: BrowserControlMode
  orchestratorMode?: CodingOrchestratorMode
  maxSteps?: number
  selectedSkillIds?: string[]
  toolSurfaceProfile?: ToolSurfaceProfileId
  runProfile?: RunProfileSelectionId
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  developerContext?: LooseOptional<AgentDeveloperContext>
}

export interface QueuedChatSubmission {
  id: string
  sessionId: string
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
  | 'turnContexts'
  | 'executionGraph'
  | 'workerThreads'
  | 'toolSurfaceProfile'
  | 'runProfile'
> & {
  kind?: ChatSessionKind
  toolSurfaceProfile?: ToolSurfaceProfileId
  runProfile?: RunProfileSelectionId
  turnContexts?: ChatTurnContextSnapshot[]
  workerThreads?: ChatWorkerThread[]
}
