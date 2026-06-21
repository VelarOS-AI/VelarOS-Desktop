import { DefaultSystemConfig } from '@velaros/core/constants/config'
import { DefaultToolSurfaceProfileId } from '@velaros/core/constants/toolSurfaceProfiles'
import { WorkspaceSpaceKind, type WorkspaceSpaceKind as WorkspaceSpaceKindValue } from '@velaros/core/constants/workspaceSpaces'
import type {
  ChatMessage,
  ChatProviderId,
  TextBlock,
  ThinkingBlock,
  ThinkingDepth,
  ToolSurfaceProfileId,
} from '@velaros/core/types'

import type { ChatRuntimeState, ChatSession, ChatSessionKind } from '@hooks/chat'

import { createCheckpointTimeline } from './conversationCheckpoints.pure'
import { createMainBranch } from './sessionBranches.pure'

let msgCounter = 0
let traceCounter = 0
let sessionCounter = 0
let runCounter = 0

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

type ChatRuntimeRunFields = Pick<ChatRuntimeState, 'lastRunStartedAt' | 'lastRunFinishedAt'>

type ChatRuntimeAwaitingFields = Pick<
  ChatRuntimeState,
  | 'awaitingConfirmationExecutionId'
  | 'awaitingConfirmationMessage'
  | 'awaitingConfirmationUserActionCards'
  | 'awaitingInputExecutionId'
  | 'awaitingInputQuestion'
>

export const genId = (): string => `msg-${Date.now()}-${++msgCounter}`
export const genTraceId = (): string => `trace-${Date.now()}-${++traceCounter}`
export const genSessionId = (): string => `session-${Date.now()}-${++sessionCounter}`
export const genRunId = (): string => `run-${Date.now()}-${++runCounter}`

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
  awaitingConfirmationUserActionCards: [],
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
  _thinkingDepth: ThinkingDepth = DefaultSystemConfig.thinkingDepth,
  selectedModel = '',
  kind: ChatSessionKind = 'chat',
  selectedProvider: Nullable<ChatProviderId> = null,
  _toolSurfaceProfile: ToolSurfaceProfileId = DefaultToolSurfaceProfileId,
  _legacyRunProfileSelection: unknown = null,
  _legacyAutoMemorySelection: unknown = null,
  goalMode: boolean = false,
  _legacyWorkspaceSandboxSelection: unknown = null,
  pureChatMode: boolean = false,
  space: WorkspaceSpaceKindValue = pureChatMode
    ? WorkspaceSpaceKind.System
    : WorkspaceSpaceKind.Project,
  projectRef: Nullable<string> = null
): ChatSession {
  const resolvedPureChatMode = space === WorkspaceSpaceKind.System
  const sessionIdentity = {
    id,
    kind,
    title: '',
    titleManuallyEdited: false,
    createdAt,
    updatedAt: createdAt,
  }
  const sessionConfiguration = {
    goalMode: resolvedPureChatMode ? false : goalMode,
    space,
    pureChatMode: resolvedPureChatMode,
    selectedProvider,
    selectedModel,
    projectRef: toNullable(projectRef?.trim()),
    workspaceVersion: 0,
  }
  const sessionConversation = {
    messages: [],
    messageRunMarkers: [],
  }
  const sessionRuntime = {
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
    debugNetworkTrace: [],
    debugIpcTrace: [],
    executionGraph: null,
    workerThreads: [],
    crewAgentRuns: [],
    checkpoints: createCheckpointTimeline(),
    headSnapshot: null,
    messagePaging: {
      loadedFromIndex: 0,
      totalCount: 0,
    },
  }
  const mainBranch = createMainBranch(createdAt)
  const sessionBranches = {
    branches: [mainBranch],
    activeBranchId: mainBranch.id,
    workspaceSourceRoot: null,
  }

  return {
    ...sessionIdentity,
    ...sessionConfiguration,
    ...sessionConversation,
    ...sessionRuntime,
    ...sessionBranches,
  }
}

export interface CreateFreshSessionOptions {
  id?: string
  createdAt?: number
  kind?: ChatSessionKind
  /** @deprecated current sessions derive runtime strategy from runProfile. */
  thinkingDepth?: ThinkingDepth
  goalMode?: boolean
  pureChatMode?: boolean
  space?: WorkspaceSpaceKindValue
  projectRef?: LooseOptional<string>
}

export function createFreshSession({
  id,
  createdAt,
  kind = 'chat',
  thinkingDepth: _thinkingDepth = DefaultSystemConfig.thinkingDepth,
  goalMode = false,
  pureChatMode = false,
  space = pureChatMode ? WorkspaceSpaceKind.System : WorkspaceSpaceKind.Project,
  projectRef = null,
}: CreateFreshSessionOptions = {}): ChatSession {
  return createSession(
    id,
    createdAt,
    _thinkingDepth,
    '',
    kind,
    null,
    DefaultToolSurfaceProfileId,
    null,
    null,
    goalMode,
    null,
    pureChatMode,
    space,
    projectRef
  )
}
