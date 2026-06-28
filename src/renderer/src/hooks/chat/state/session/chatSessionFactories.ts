import { WorkspaceSpaceKind, type WorkspaceSpaceKind as WorkspaceSpaceKindValue } from '@velaros/core/constants/workspaceSpaces'
import type {
  ChatMessage,
  ChatProviderId,
  TextBlock,
  ThinkingBlock,
  ThinkingDepth,
} from '@velaros/core/types'

import type {
  ChatFolder,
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
  | 'folderId'
  | 'kind'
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
  /** 从 folder 反范式下来的会话类型。 */
  kind?: ChatSessionKind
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
  kind = 'chat',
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
    folderId: toNullable(folderId?.trim()) ?? '',
    kind,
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

/** 创建一个空 Folder（目录/容器）；成员后续由 createSession 加入。 */
export function createFolder({
  id = genSessionId(),
  createdAt = Date.now(),
  kind = 'chat',
}: { id?: string; createdAt?: number; kind?: ChatSessionKind } = {}): ChatFolder {
  return {
    id,
    kind,
    title: '',
    titleManuallyEdited: false,
    createdAt,
    updatedAt: createdAt,
    memberSessionIds: [],
    activeMemberSessionId: '',
  }
}

export interface CreateSessionOptions {
  id?: string
  folderId: string
  kind?: ChatSessionKind
  createdAt?: number
  selectedModel?: string
  selectedProvider?: Nullable<ChatProviderId>
  goalMode?: boolean
  pureChatMode?: boolean
  /** 工作区创建即固定。无 projectRef 即 System。 */
  space?: WorkspaceSpaceKindValue
  projectRef?: LooseOptional<string>
  browserSiteUrl?: LooseOptional<string>
}

/** 创建一个工作区固定的成员会话（ChatSession）。 */
export function createSession({
  id = genSessionId(),
  folderId,
  kind = 'chat',
  createdAt = Date.now(),
  selectedModel = '',
  selectedProvider = null,
  goalMode = false,
  pureChatMode = false,
  space = WorkspaceSpaceKind.System,
  projectRef = null,
  browserSiteUrl = null,
}: CreateSessionOptions): ChatSession {
  return createWorkspaceContext({
    id,
    folderId,
    kind,
    space,
    rootPath: toNullable(projectRef?.trim()),
    browserSiteUrl,
    goalMode: space === WorkspaceSpaceKind.System ? false : goalMode,
    pureChatMode,
    selectedProvider,
    selectedModel,
    createdAt,
    updatedAt: createdAt,
  })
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

/**
 * 新建一段对话：一个 Folder + 一个默认成员会话（按 projectRef 决定 system/project）。
 * 返回 folder 与其首个成员；调用方放入 state.folders / state.sessions 并置活跃。
 */
export function createFreshFolder({
  id,
  createdAt = Date.now(),
  kind = 'chat',
  goalMode = false,
  pureChatMode = false,
  projectRef = null,
  space = toNullable(projectRef?.trim())
    ? WorkspaceSpaceKind.Project
    : WorkspaceSpaceKind.System,
}: CreateFreshSessionOptions = {}): { folder: ChatFolder; session: ChatSession } {
  const folder = createFolder({ id, createdAt, kind })
  const session = createSession({
    folderId: folder.id,
    kind,
    createdAt,
    goalMode,
    pureChatMode,
    space,
    projectRef,
  })
  return {
    folder: { ...folder, memberSessionIds: [session.id], activeMemberSessionId: session.id },
    session,
  }
}

/** @deprecated 用 createFreshFolder。保留薄封装便于逐步迁移调用点。 */
export function createFreshSession(
  options: CreateFreshSessionOptions = {}
): { folder: ChatFolder; session: ChatSession } {
  return createFreshFolder(options)
}
