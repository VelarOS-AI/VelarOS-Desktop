import type {
  AgentDeveloperContext,
  ChatAttachmentMeta,
  ChatContextCompactionTrigger,
  ChatContextEvidenceRecord,
  ChatMessage,
  ChatPromptFeatureId,
  ChatSessionContextView,
  ChatSessionContextViewStore,
  CodingOrchestratorMode,
  SerializedMessage,
  StreamAssistantRawPayload,
  StreamExecutionGraphPayload,
  StreamTurnContextPayload,
  StreamUsageTelemetryPayload,
  StreamWorkerThreadPayload,
} from '@shared/types'
import type { TeamExecutionPhase, TeamStrategy } from '@shared/types'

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
  detail: string | null
  turnCount: number | null
  turnKind: ChatMessageRunMarkerTurnKind | null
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
  trigger?: ChatContextCompactionTrigger | null
  requestedAt: number | null
  startedAt: number | null
  finishedAt: number | null
  error: string | null
}

export interface ChatRuntimeState {
  status: ChatRunStatus
  teamPhase: TeamExecutionPhase | null
  activeTurn: number | null
  completedTurns: number
  isContextCompacting: boolean
  contextCompaction: ChatRuntimeContextCompactionState
  lastContextCompactionAt: number | null
  lastContextUsageEstimate: ChatRuntimeContextUsageEstimate | null
  usageTelemetry: StreamUsageTelemetryPayload[]
  evidenceLedger: ChatContextEvidenceRecord[]
  lastError: string | null
  connectionRetryAttempt: number | null
  connectionRetryMaxAttempts: number | null
  connectionRetryMessage: string | null
  lastRunStartedAt: number | null
  lastRunFinishedAt: number | null
  awaitingConfirmationExecutionId: string | null
  awaitingConfirmationMessage: string | null
  awaitingInputExecutionId: string | null
  awaitingInputQuestion: string | null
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
  roleId: StreamTurnContextPayload['roleId'] | null
  roleLabel: string | null
  roleDescription: string | null
  workflowType: StreamTurnContextPayload['workflowType'] | null
  roleExpectedOutput: StreamTurnContextPayload['roleExpectedOutput'] | null
  roleSkillMarkdown: string | null
  roleRouteNote: string | null
  roleRuntimeModel: StreamTurnContextPayload['roleRuntimeModel']
  systemPrompt: string
  devEnvironmentContext: StreamTurnContextPayload['devEnvironmentContext']
  stableCutoff: number
  promptSegments: StreamTurnContextPayload['promptSegments']
  skippedPromptSegments: StreamTurnContextPayload['skippedPromptSegments']
  messages: StreamTurnContextPayload['messages']
  allowedTools: string[]
  enabledToolCategories: StreamTurnContextPayload['enabledToolCategories']
  clientRequest: SerializedMessage[] | null
  assistantResponse: StreamAssistantRawPayload['content'] | null
}

export interface ChatWorkerThread {
  threadId: string
  taskId: string | null
  nodeId: string | null
  title: string
  roleId: StreamWorkerThreadPayload['roleId'] | null
  phase: StreamWorkerThreadPayload['phase'] | null
  status: StreamWorkerThreadPayload['status'] | null
  workspaceTarget: StreamWorkerThreadPayload['workspaceTarget'] | null
  dag: StreamWorkerThreadPayload['dag'] | null
  startedAt: number
  updatedAt: number
  output: string | null
  summary: string | null
  error: string | null
}

export interface ChatSession {
  id: string
  kind: ChatSessionKind
  title: string
  createdAt: number
  updatedAt: number
  teamStrategy: TeamStrategy
  selectedModel: string
  workspaceVersion: number
  messages: ChatMessage[]
  messageRunMarkers: ChatMessageRunMarker[]
  isStreaming: boolean
  runtime: ChatRuntimeState
  contextView: ChatSessionContextView | null
  contextViewStore: ChatSessionContextViewStore
  trace: ChatTraceEvent[]
  turnContexts: ChatTurnContextSnapshot[]
  executionGraph: StreamExecutionGraphPayload | null
  workerThreads: ChatWorkerThread[]
  /**
   * 存在则表示该 session 的消息仅被部分加载，尚有更老的内容在磁盘上等待加载。
   * null 表示全量加载完毕。
   */
  messagePaging: {
    /** 当前 messages[]在全量数组中的起始下标（messages[loadedFromIndex..] 已在内存） */
    loadedFromIndex: number
    /** 全量消息数 */
    totalCount: number
  } | null
}

export interface ChatState {
  sessions: ChatSession[]
  activeSessionId: string
}

export interface ChatComposerSubmission {
  displayText: string
  summary: string
  attachments: ChatAttachmentMeta[]
  serialized: SerializedMessage
  isGuidance?: boolean
  promptFeatures?: ChatPromptFeatureId[]
  orchestratorMode?: CodingOrchestratorMode
  selectedSkillIds?: string[]
  developerContext?: AgentDeveloperContext | null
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
  'kind' | 'turnContexts' | 'executionGraph' | 'workerThreads'
> & {
  kind?: ChatSessionKind
  turnContexts?: ChatTurnContextSnapshot[]
  workerThreads?: ChatWorkerThread[]
}
