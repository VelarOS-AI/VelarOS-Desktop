import type { ChatMessage, TextBlock } from '@velaros/ipc/protocol'

import { toNullable } from '@velaros-ai/velaros/core'
import type { ChatProviderId } from '@velaros-ai/velaros/model/contracts'

import type {
  ChatFolder,
  ChatRuntimeState,
  ChatSession,
} from '@/hooks/chat/runtime/models/chatTypes'

let msgCounter = 0
let traceCounter = 0
let sessionCounter = 0
let runCounter = 0

export const genId = (): string => `msg-${Date.now()}-${++msgCounter}`
export const genTraceId = (): string => `trace-${Date.now()}-${++traceCounter}`
const genSessionId = (): string => `session-${Date.now()}-${++sessionCounter}`
export const genRunId = (): string => `run-${Date.now()}-${++runCounter}`

export const makeTextBlock = (text: string, tone: TextBlock['tone'] = 'default'): TextBlock => ({
  type: 'text',
  text,
  tone,
})

export const createAssistantTextMessage = (
  text: string,
  tone: TextBlock['tone'] = 'default',
  scope: Pick<ChatMessage, 'runId' | 'turnId'> = {}
): ChatMessage => ({
  id: genId(),
  role: 'assistant',
  runId: scope.runId,
  turnId: scope.turnId,
  blocks: [makeTextBlock(text, tone)],
  timestamp: Date.now(),
})

export const createRuntimeState = (): ChatRuntimeState => ({
  status: 'idle',
  teamPhase: null,
  activeTurn: null,
  completedTurns: 0,
  lastContextUsageEstimate: null,
  usageTelemetry: [],
  lastError: null,
  connectionRetryAttempt: null,
  connectionRetryMaxAttempts: null,
  connectionRetryMessage: null,
  lastRunStartedAt: null,
  lastRunFinishedAt: null,
  awaitingConfirmationId: null,
  awaitingConfirmationExecutionId: null,
  awaitingConfirmationMessage: null,
  awaitingInputExecutionId: null,
  awaitingInputQuestion: null,
})

interface CreateSessionOptions {
  id?: string
  personId?: LooseOptional<string>
  folderId?: LooseOptional<string>
  title?: LooseOptional<string>
  createdAt?: number
  selectedModel?: string
  selectedProvider?: LooseOptional<ChatProviderId>
  goalMode?: boolean
  planMode?: boolean
}

/** 新对话从当前对话取得独立的模型与执行模式配置。 */
export function inheritChatSessionConfiguration(
  session: ChatSession
): Pick<ChatSession, 'selectedProvider' | 'selectedModel' | 'goalMode' | 'planMode'> {
  const { selectedProvider, selectedModel, goalMode, planMode } = session
  return { selectedProvider, selectedModel, goalMode, planMode }
}

/** 人员与能力由执行装配，基础会话没有资源类型或附加指令。 */
export function createSession(options: CreateSessionOptions = {}): ChatSession {
  const createdAt = options.createdAt ?? Date.now()
  const identity = {
    id: options.id ?? genSessionId(),
    personId: options.personId ?? null,
    folderId: toNullable(options.folderId?.trim()),
    title: options.title?.trim() ?? '',
    titleManuallyEdited: false,
    archivedAt: null,
    isMemberPinned: false,
    rootSidebarOrder: null,
    createdAt,
    updatedAt: createdAt,
  }
  const configuration = {
    goalMode: options.goalMode ?? false,
    planMode: options.planMode ?? false,
    selectedProvider: options.selectedProvider ?? null,
    selectedModel: options.selectedModel?.trim() ?? '',
  }
  const conversationRuntime = {
    messages: [],
    messageRunMarkers: [],
    isStreaming: false,
    runtime: createRuntimeState(),
    nextStepSuggestionCache: null,
    trace: [],
    turnContexts: [],
    workerThreads: [],
    activeBranchId: `main-${createdAt}`,
    messagePaging: null,
  }
  return { ...identity, ...configuration, ...conversationRuntime }
}

export function createFolder({
  id = genSessionId(),
  createdAt = Date.now(),
  title = '',
}: {
  id?: string
  createdAt?: number
  title?: string
} = {}): ChatFolder {
  return {
    id,
    title: title.trim(),
    isPinned: false,
    sidebarOrder: null,
    archivedAt: null,
    createdAt,
    updatedAt: createdAt,
    memberSessionIds: [],
  }
}

export function createFreshFolder(options: CreateSessionOptions = {}): {
  folder: ChatFolder
  session: ChatSession
} {
  const folder = createFolder({ createdAt: options.createdAt })
  const session = createSession({ ...options, folderId: folder.id })
  return { folder: { ...folder, memberSessionIds: [session.id] }, session }
}
