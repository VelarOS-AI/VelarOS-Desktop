import { isObject, toNullable, toOptional } from '@velaros-ai/core'
import { normalizePromptFeatures } from '@velaros-ai/core/constants/promptFeatures'
import type { ChatMessage, ChatPromptFeatureId, TextBlock, ThinkingBlock, ThinkingDepth } from '@velaros-ai/core/types'
import type { ChatProviderId } from '@velaros-ai/model-runtime/contracts'

import {
  WorkspaceSpaceKind,
  type WorkspaceSpaceKind as WorkspaceSpaceKindValue,
} from '@shared/capabilities/DesktopCapabilityScopes'
import {
  getWorkspaceSpaceDescriptor,
  isSiteBoundSpace,
} from '@components/business/workspace/workspaceSpaceDescriptors'
import type {
  ChatFolder,
  ChatFolderSurfaceScope,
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
  | 'handoffSuggestion'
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

export const createHandoffSuggestionState = (): ChatRuntimeState['handoffSuggestion'] => ({
  status: 'idle',
  compactionGenerations: 0,
  lastCompactionSourceCount: null,
  lastCompactionAfterPercent: null,
  runwaySamples: [],
  snoozedAtGenerations: null,
  snoozedAtMessageCount: null,
  armedCardId: null,
  handedOffToFolderId: null,
  updatedAt: 0,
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
  handoffSuggestion: createHandoffSuggestionState(),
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
  | 'isPinned'
  | 'isMemberPinned'
  | 'sidebarOrder'
  | 'space'
  | 'rootPath'
  | 'browserSiteUrl'
  | 'goalMode'
  | 'promptFeatures'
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
  nextStepSuggestionCache: null,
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
  promptFeatures?: ChatPromptFeatureId[]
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
  promptFeatures = [],
  pureChatMode = false,
  selectedProvider = null,
  selectedModel = '',
  workspaceVersion = 0,
  createdAt = Date.now(),
  updatedAt = createdAt,
}: CreateWorkspaceContextOptions = {}): ChatWorkspaceContext {
  const normalizedRootPath = toNullable(rootPath?.trim())
  // 空间可组装（宪章 §2）：站点 URL/标题派生/目标模式能力位均查空间 descriptor，不再按枚举硬分派。
  const spaceDescriptor = getWorkspaceSpaceDescriptor(space)
  const normalizedBrowserSiteUrl = isSiteBoundSpace(space)
    ? toNullable(normalizeBrowserDisplayUrl(browserSiteUrl))
    : null
  return {
    id,
    folderId: toNullable(folderId?.trim()) ?? '',
    kind,
    title:
      title?.trim() ||
      (isSiteBoundSpace(space)
        ? deriveBrowserWorkspaceContextTitle(normalizedBrowserSiteUrl)
        : deriveWorkspaceContextTitle(normalizedRootPath, 'Workspace')),
    isPinned: false,
    isMemberPinned: false,
    sidebarOrder: null,
    space,
    rootPath: normalizedRootPath,
    browserSiteUrl: normalizedBrowserSiteUrl,
    goalMode: spaceDescriptor.supportsGoalMode ? goalMode : false,
    promptFeatures: pureChatMode ? [] : normalizePromptFeatures(promptFeatures),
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
  surfaceScope = null,
}: {
  id?: string
  createdAt?: number
  kind?: ChatSessionKind
  surfaceScope?: LooseOptional<ChatFolderSurfaceScope>
} = {}): ChatFolder {
  return {
    id,
    kind,
    title: '',
    titleManuallyEdited: false,
    isPinned: false,
    sidebarOrder: null,
    archivedAt: null,
    archivedMembers: [],
    surfaceScope,
    createdAt,
    updatedAt: createdAt,
    memberSessionIds: [],
    activeMemberSessionId: '',
  }
}

export interface CreateSessionOptions {
  id?: string
  /** 所属 folder id；省略时默认 = 该会话自身 id（自成一个 folder，主要用于测试/独立成员）。 */
  folderId?: string
  kind?: ChatSessionKind
  /** 工作区名称；省略时由 space/projectRef 派生（系统→Workspace，项目→repo 名，浏览器→站点）。 */
  title?: LooseOptional<string>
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
export function createSession(options?: CreateSessionOptions): ChatSession
/** @deprecated 旧位置参数签名，仅供既有测试夹具调用。 */
export function createSession(
  id: string,
  createdAt?: number,
  thinkingDepth?: unknown,
  selectedModel?: string,
  kind?: ChatSessionKind,
  selectedProvider?: Nullable<ChatProviderId>,
  toolSurfaceProfile?: unknown,
  legacyRunProfile?: unknown,
  legacyAutoMemory?: unknown,
  goalMode?: boolean,
  legacyWorkspaceSandbox?: unknown,
  pureChatMode?: boolean,
  space?: WorkspaceSpaceKindValue,
  projectRef?: Nullable<string>
): ChatSession
export function createSession(
  arg?: string | CreateSessionOptions,
  legacyCreatedAt?: number,
  _thinkingDepth?: unknown,
  legacySelectedModel?: string,
  legacyKind?: ChatSessionKind,
  legacySelectedProvider?: Nullable<ChatProviderId>,
  _toolSurfaceProfile?: unknown,
  _legacyRunProfile?: unknown,
  _legacyAutoMemory?: unknown,
  legacyGoalMode?: boolean,
  _legacyWorkspaceSandbox?: unknown,
  legacyPureChatMode?: boolean,
  legacySpace?: WorkspaceSpaceKindValue,
  legacyProjectRef?: Nullable<string>
): ChatSession {
  const options: CreateSessionOptions = isObject(arg)
    ? arg
    : {
        id: arg,
        createdAt: legacyCreatedAt,
        selectedModel: legacySelectedModel,
        kind: legacyKind,
        selectedProvider: legacySelectedProvider,
        goalMode: legacyGoalMode,
        pureChatMode: legacyPureChatMode,
        space: legacySpace,
        projectRef: legacyProjectRef,
      }
  const id = options.id ?? genSessionId()
  const folderId = toNullable(options.folderId?.trim()) ?? id
  return createWorkspaceContext({
    id,
    folderId,
    kind: options.kind ?? 'chat',
    title: toOptional(options.title),
    space: options.space ?? WorkspaceSpaceKind.System,
    rootPath: options.projectRef,
    browserSiteUrl: options.browserSiteUrl,
    goalMode: !!options.goalMode,
    pureChatMode: !!options.pureChatMode,
    selectedProvider: toNullable(options.selectedProvider),
    selectedModel: options.selectedModel ?? '',
    createdAt: options.createdAt ?? Date.now(),
    updatedAt: options.createdAt ?? Date.now(),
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
  surfaceScope?: LooseOptional<ChatFolderSurfaceScope>
  space?: WorkspaceSpaceKindValue
  projectRef?: LooseOptional<string>
  /** 首个成员（默认系统工作区）的名称；省略时由工厂派生。 */
  title?: LooseOptional<string>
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
  surfaceScope = null,
  projectRef = null,
  title,
  space = toNullable(projectRef?.trim()) ? WorkspaceSpaceKind.Project : WorkspaceSpaceKind.System,
}: CreateFreshSessionOptions = {}): { folder: ChatFolder; session: ChatSession } {
  const folder = createFolder({ id, createdAt, kind, surfaceScope })
  const session = createSession({
    folderId: folder.id,
    kind,
    createdAt,
    goalMode,
    pureChatMode,
    space,
    projectRef,
    title,
  })
  return {
    folder: {
      ...folder,
      memberSessionIds: [session.id],
      activeMemberSessionId: session.id,
    },
    session,
  }
}

/** @deprecated 用 createFreshFolder。保留薄封装便于逐步迁移调用点。 */
export function createFreshSession(options: CreateFreshSessionOptions = {}): {
  folder: ChatFolder
  session: ChatSession
} {
  return createFreshFolder(options)
}
