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

import type {
  ChatRuntimeState,
  ChatSession,
  ChatSessionKind,
  ChatWorkspaceContext,
} from '@hooks/chat'
import { normalizeBrowserDisplayUrl } from '@utils/browser/browserAddress.utils'

import { createCheckpointTimeline } from './conversationCheckpoints.pure'

let msgCounter = 0
let traceCounter = 0
let sessionCounter = 0
let runCounter = 0
let workspaceContextCounter = 0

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
export const genWorkspaceContextId = (): string =>
  `workspace-context-${Date.now()}-${++workspaceContextCounter}`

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

type WorkspaceContextRuntimeFields = Omit<
  ChatWorkspaceContext,
  | 'id'
  | 'title'
  | 'space'
  | 'rootPath'
  | 'browserSiteUrl'
  | 'goalMode'
  | 'pureChatMode'
  | 'selectedProvider'
  | 'selectedModel'
  | 'workspaceVersion'
  | 'createdAt'
  | 'updatedAt'
>

const createEmptyContextViewStore = (): ChatWorkspaceContext['contextViewStore'] => ({
  activeViewId: null,
  views: [],
  maxViews: 8,
})

const createWorkspaceContextRuntimeFields = (createdAt: number): WorkspaceContextRuntimeFields => ({
    messages: [],
    messageRunMarkers: [],
    isStreaming: false,
    runtime: createRuntimeState(),
    contextView: null,
    contextViewStore: createEmptyContextViewStore(),
    trace: [],
    turnContexts: [],
    debugNetworkTrace: [],
    debugIpcTrace: [],
    executionGraph: null,
    workerThreads: [],
    crewAgentRuns: [],
    checkpoints: createCheckpointTimeline(),
    headSnapshot: null,
    branches: [],
    activeBranchId: `main-${createdAt}`,
    workspaceSourceRoot: null,
    messagePaging: {
      loadedFromIndex: 0,
      totalCount: 0,
    },
  })

function deriveWorkspaceContextTitle(rootPath: Nullable<string>, fallback: string): string {
  if (!rootPath) return fallback
  const parts = rootPath.split('/').filter((part) => !!part)
  return parts.at(-1) || fallback
}

function deriveBrowserWorkspaceContextTitle(browserSiteUrl: Nullable<string>): string {
  if (!browserSiteUrl) return 'Browser'
  const withoutProtocol = browserSiteUrl.replace(/^[a-z][a-z0-9+.-]*:\/\//iu, '')
  const hostWithAuth = withoutProtocol.split(/[/?#]/u)[0]?.trim()
  const host = hostWithAuth?.split('@').pop()?.split(':')[0]?.trim()
  return host || 'Browser'
}

export interface CreateWorkspaceContextOptions {
  id?: string
  /** 所属 folder id（= 容器 session id）；迁移期把分组键落到每个工作区上。 */
  folderId?: LooseOptional<string>
  title?: string
  space?: WorkspaceSpaceKindValue
  rootPath?: LooseOptional<string>
  browserSiteUrl?: LooseOptional<string>
  goalMode?: boolean
  pureChatMode?: boolean
  selectedProvider?: LooseOptional<ChatProviderId>
  selectedModel?: string
  workspaceVersion?: number
  createdAt?: number
  updatedAt?: number
}

export function createWorkspaceContext({
  id = genWorkspaceContextId(),
  folderId,
  title,
  space = WorkspaceSpaceKind.Project,
  rootPath = null,
  browserSiteUrl = null,
  goalMode = false,
  pureChatMode = false,
  selectedProvider = null,
  selectedModel = '',
  workspaceVersion = 0,
  createdAt = Date.now(),
  updatedAt = createdAt,
}: CreateWorkspaceContextOptions = {}): ChatWorkspaceContext {
  const normalizedRootPath = toNullable(rootPath?.trim())
  const normalizedBrowserSiteUrl =
    space === WorkspaceSpaceKind.Browser
      ? toNullable(normalizeBrowserDisplayUrl(browserSiteUrl))
      : null
  return {
    id,
    ...(toNullable(folderId?.trim()) ? { folderId: folderId!.trim() } : {}),
    title:
      title?.trim() ||
      (space === WorkspaceSpaceKind.Browser
        ? deriveBrowserWorkspaceContextTitle(normalizedBrowserSiteUrl)
        : deriveWorkspaceContextTitle(normalizedRootPath, 'Workspace')),
    space,
    rootPath: normalizedRootPath,
    browserSiteUrl: normalizedBrowserSiteUrl,
    goalMode: space === WorkspaceSpaceKind.System ? false : goalMode,
    pureChatMode,
    selectedProvider,
    selectedModel: selectedModel.trim(),
    workspaceVersion,
    createdAt,
    updatedAt,
    ...createWorkspaceContextRuntimeFields(createdAt),
  }
}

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
  // space 不再由 pureChatMode 派生：二者正交。无 projectRef 即 System 工作区。
  space: WorkspaceSpaceKindValue = WorkspaceSpaceKind.System,
  projectRef: Nullable<string> = null
): ChatSession {
  const resolvedGoalMode = space === WorkspaceSpaceKind.System ? false : goalMode
  const sessionIdentity = {
    id,
    kind,
    title: '',
    titleManuallyEdited: false,
    createdAt,
    updatedAt: createdAt,
  }
  const sessionConfiguration = {
    goalMode: resolvedGoalMode,
    space,
    pureChatMode,
    selectedProvider,
    selectedModel,
    projectRef: toNullable(projectRef?.trim()),
    workspaceVersion: 0,
  }
  const activeWorkspaceContext = createWorkspaceContext({
    folderId: id,
    space,
    rootPath: toNullable(projectRef?.trim()),
    goalMode: resolvedGoalMode,
    pureChatMode,
    selectedProvider,
    selectedModel,
    workspaceVersion: sessionConfiguration.workspaceVersion,
    createdAt,
    updatedAt: createdAt,
  })
  const activeWorkspaceFields = createWorkspaceContextRuntimeFields(createdAt)

  return {
    ...sessionIdentity,
    ...sessionConfiguration,
    activeWorkspaceContextId: activeWorkspaceContext.id,
    workspaceContexts: [activeWorkspaceContext],
    ...activeWorkspaceFields,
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
  projectRef = null,
  // 工作区由 projectRef 决定（无 root 即 System），不再由 pureChatMode 派生 space。
  space = toNullable(projectRef?.trim())
    ? WorkspaceSpaceKind.Project
    : WorkspaceSpaceKind.System,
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
