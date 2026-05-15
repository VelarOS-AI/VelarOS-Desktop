import { DefaultSystemConfig } from '@shared/constants/config'
import type { ChatMessage, TeamStrategy,TextBlock, ThinkingBlock } from '@shared/types'
import type { ChatRuntimeState, ChatSession, ChatSessionKind } from '@hooks/chat'

let msgCounter = 0
let traceCounter = 0
let sessionCounter = 0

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

export const createRuntimeState = (): ChatRuntimeState => ({
  status: 'idle',
  teamPhase: null,
  activeTurn: null,
  completedTurns: 0,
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
  lastError: null,
  connectionRetryAttempt: null,
  connectionRetryMaxAttempts: null,
  connectionRetryMessage: null,
  lastRunStartedAt: null,
  lastRunFinishedAt: null,
  awaitingConfirmationExecutionId: null,
  awaitingConfirmationMessage: null,
  awaitingInputExecutionId: null,
  awaitingInputQuestion: null,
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
