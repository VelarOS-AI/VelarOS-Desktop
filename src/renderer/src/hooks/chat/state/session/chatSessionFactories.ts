import {
  DefaultSessionAutoMemoryEnabled,
  DefaultSessionPermissionApprovalMode,
  DefaultSessionWebSearchEnabled,
  DefaultSystemConfig,
} from '@velaros/core/constants/config'
import { DefaultRunProfileSelectionId } from '@velaros/core/constants/runProfiles'
import { DefaultToolSurfaceProfileId } from '@velaros/core/constants/toolSurfaceProfiles'
import type {
  ChatMessage,
  ChatProviderId,
  RunProfileSelectionId,
  SessionPermissionApprovalMode,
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
  permissionApprovalMode: SessionPermissionApprovalMode = DefaultSessionPermissionApprovalMode,
  _toolSurfaceProfile: ToolSurfaceProfileId = DefaultToolSurfaceProfileId,
  runProfile: RunProfileSelectionId = DefaultRunProfileSelectionId,
  autoMemoryEnabled: boolean = DefaultSessionAutoMemoryEnabled,
  goalMode: boolean = false,
  workspaceSandboxEnabled: boolean = false,
  webSearchEnabled: boolean = DefaultSessionWebSearchEnabled,
  pureChatMode: boolean = false
): ChatSession {
  const sessionIdentity = {
    id,
    kind,
    title: '',
    titleManuallyEdited: false,
    createdAt,
    updatedAt: createdAt,
  }
  const sessionConfiguration = {
    autoMemoryEnabled,
    goalMode,
    pureChatMode,
    webSearchEnabled,
    workspaceSandboxEnabled,
    runProfile,
    permissionApprovalMode,
    selectedProvider,
    selectedModel,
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
  autoMemoryEnabled?: boolean
  goalMode?: boolean
  pureChatMode?: boolean
  webSearchEnabled?: boolean
  workspaceSandboxEnabled?: boolean
}

export function createFreshSession({
  id,
  createdAt,
  kind = 'chat',
  thinkingDepth: _thinkingDepth = DefaultSystemConfig.thinkingDepth,
  autoMemoryEnabled = DefaultSessionAutoMemoryEnabled,
  goalMode = false,
  pureChatMode = false,
  webSearchEnabled = DefaultSessionWebSearchEnabled,
  workspaceSandboxEnabled = false,
}: CreateFreshSessionOptions = {}): ChatSession {
  return createSession(
    id,
    createdAt,
    _thinkingDepth,
    '',
    kind,
    null,
    DefaultSessionPermissionApprovalMode,
    DefaultToolSurfaceProfileId,
    DefaultRunProfileSelectionId,
    autoMemoryEnabled,
    goalMode,
    workspaceSandboxEnabled,
    webSearchEnabled,
    pureChatMode
  )
}
