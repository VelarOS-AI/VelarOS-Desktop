import { DefaultSystemConfig } from '@shared/constants/config'
import type { ChatMessage, TeamStrategy,TextBlock, ThinkingBlock } from '@shared/types'
import type { ChatRuntimeState, ChatSession, ChatSessionKind } from '@hooks/chat'

let msgCounter = 0
let traceCounter = 0
let sessionCounter = 0

type ChatRuntimeProgressFields = Pick<
  ChatRuntimeState,
  'status' | 'teamPhase' | 'activeTurn' | 'completedTurns'
>

type ChatRuntimeContextFields = Pick<
  ChatRuntimeState,
  | 'isContextCompacting'
  | 'contextCompaction'
  | 'lastContextCompactionAt'
  | 'lastContextUsageEstimate'
  | 'usageTelemetry'
  | 'evidenceLedger'
>

type ChatRuntimeConnectionFields = Pick<
  ChatRuntimeState,
  'lastError' | 'connectionRetryAttempt' | 'connectionRetryMaxAttempts' | 'connectionRetryMessage'
>

type ChatRuntimeRunFields = Pick<
  ChatRuntimeState,
  'lastRunStartedAt' | 'lastRunFinishedAt'
>

type ChatRuntimeAwaitingFields = Pick<
  ChatRuntimeState,
  | 'awaitingConfirmationExecutionId'
  | 'awaitingConfirmationMessage'
  | 'awaitingInputExecutionId'
  | 'awaitingInputQuestion'
>

export const genId = (): string => `msg-${Date.now()}-${++msgCounter}`
export const genTraceId = (): string => `trace-${Date.now()}-${++traceCounter}`
export const genSessionId = (): string => `session-${Date.now()}-${++sessionCounter}`

export const makeTextBlock = (text: string, tone: TextBlock['tone'] = 'default'): TextBlock => ({
  type: 'text',
  text,
  tone,
})

export const makeThinkingBlock = (text: string, streamId?: string): ThinkingBlock => ({
  type: 'thinking',
  text,
  streamId,
})

export const createAssistantTextMessage = (
  text: string,
  tone: TextBlock['tone'] = 'default'
): ChatMessage => ({
  id: genId(),
  role: 'assistant',
  blocks: [makeTextBlock(text, tone)],
  timestamp: Date.now(),
})

const createRuntimeProgressFields = (): ChatRuntimeProgressFields => ({
  status: 'idle',
  teamPhase: null,
  activeTurn: null,
  completedTurns: 0,
})

const createRuntimeContextFields = (): ChatRuntimeContextFields => ({
  isContextCompacting: false,
  contextCompaction: {
    status: 'idle',
    trigger: null,
    requestedAt: null,
    startedAt: null,
    finishedAt: null,
    error: null,
  },
  lastContextCompactionAt: null,
  lastContextUsageEstimate: null,
  usageTelemetry: [],
  evidenceLedger: [],
})

const createRuntimeConnectionFields = (): ChatRuntimeConnectionFields => ({
  lastError: null,
  connectionRetryAttempt: null,
  connectionRetryMaxAttempts: null,
  connectionRetryMessage: null,
})

const createRuntimeRunFields = (): ChatRuntimeRunFields => ({
  lastRunStartedAt: null,
  lastRunFinishedAt: null,
})

const createRuntimeAwaitingFields = (): ChatRuntimeAwaitingFields => ({
  awaitingConfirmationExecutionId: null,
  awaitingConfirmationMessage: null,
  awaitingInputExecutionId: null,
  awaitingInputQuestion: null,
})

export const createRuntimeState = (): ChatRuntimeState => ({
  ...createRuntimeProgressFields(),
  ...createRuntimeContextFields(),
  ...createRuntimeConnectionFields(),
  ...createRuntimeRunFields(),
  ...createRuntimeAwaitingFields(),
  stickyDockItems: [],
})

export function createSession(
  id = genSessionId(),
  createdAt = Date.now(),
  teamStrategy: TeamStrategy = DefaultSystemConfig.teamStrategy,
  selectedModel = '',
  kind: ChatSessionKind = 'chat'
): ChatSession {
  return {
    id,
    kind,
    title: '',
    createdAt,
    updatedAt: createdAt,
    teamStrategy,
    selectedModel,
    workspaceVersion: 0,
    messages: [],
    messageRunMarkers: [],
    isStreaming: false,
    runtime: createRuntimeState(),
    contextView: null,
    contextViewStore: {
      activeViewId: null,
      views: [],
      maxViews: 8,
    },
    trace: [],
    turnContexts: [],
    executionGraph: null,
    workerThreads: [],
    messagePaging: {
      loadedFromIndex: 0,
      totalCount: 0,
    },
  }
}
