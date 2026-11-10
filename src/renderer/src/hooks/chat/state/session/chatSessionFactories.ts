import type { ChatMessage, TextBlock } from '@velaros/ipc/protocol'

import { toNullable, toOptional } from '@velaros-ai/velaros/core'
import type { ChatProviderId } from '@velaros-ai/velaros/model/contracts'

import {
  WorkspaceSpaceKind,
  type WorkspaceSpaceKind as WorkspaceSpaceKindValue,
} from '@shared/capabilities/DesktopCapabilityScopes'
import {
  getWorkspaceSpaceDescriptor,
  isSiteBoundSpace,
} from '@/components/business/workspace/workspaceSpaceDescriptors'
import type {
  ChatFolder,
  ChatRuntimeState,
  ChatSession,
} from '@/hooks/chat/runtime/models/chatTypes'
import { normalizeBrowserDisplayUrl } from '@/utils/workspace/browserAddress.utils'

let msgCounter = 0
let traceCounter = 0
let sessionCounter = 0
let runCounter = 0
let workspaceContextCounter = 0

export const genId = (): string => `msg-${Date.now()}-${++msgCounter}`
export const genTraceId = (): string => `trace-${Date.now()}-${++traceCounter}`
const genSessionId = (): string => `session-${Date.now()}-${++sessionCounter}`
export const genRunId = (): string => `run-${Date.now()}-${++runCounter}`
const genWorkspaceContextId = (): string =>
  `workspace-context-${Date.now()}-${++workspaceContextCounter}`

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

type WorkspaceContextRuntimeFields = Omit<
  ChatSession,
  | 'id'
  | 'personId'
  | 'folderId'
  | 'title'
  | 'isMemberPinned'
  | 'space'
  | 'resourceView'
  | 'rootPath'
  | 'browserSiteUrl'
  | 'goalMode'
  | 'planMode'
  | 'selectedProvider'
  | 'selectedModel'
  | 'workspaceVersion'
  | 'createdAt'
  | 'updatedAt'
>

const createWorkspaceContextRuntimeFields = (createdAt: number): WorkspaceContextRuntimeFields => ({
  messages: [],
  messageRunMarkers: [],
  isStreaming: false,
  runtime: createRuntimeState(),
  nextStepSuggestionCache: null,
  trace: [],
  turnContexts: [],
  workerThreads: [],
  activeBranchId: `main-${createdAt}`,
  workspaceSourceRoot: null,
  messagePaging: null,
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

interface CreateWorkspaceContextOptions {
  id?: string
  personId?: LooseOptional<string>
  /** 所属 folder id（= 容器 session id）；迁移期把分组键落到每个工作区上。 */
  folderId?: LooseOptional<string>
  title?: string
  space?: WorkspaceSpaceKindValue
  resourceView?: ChatSession['resourceView']
  rootPath?: LooseOptional<string>
  browserSiteUrl?: LooseOptional<string>
  goalMode?: boolean
  planMode?: boolean
  selectedProvider?: LooseOptional<ChatProviderId>
  selectedModel?: string
  workspaceVersion?: number
  createdAt?: number
  updatedAt?: number
}

function createWorkspaceContext({
  id = genWorkspaceContextId(),
  personId,
  folderId,
  title,
  space = WorkspaceSpaceKind.Project,
  resourceView = isSiteBoundSpace(space) ? 'browser' : 'files',
  rootPath = null,
  browserSiteUrl = null,
  goalMode = false,
  planMode = false,
  selectedProvider = null,
  selectedModel = '',
  workspaceVersion = 0,
  createdAt = Date.now(),
  updatedAt = createdAt,
}: CreateWorkspaceContextOptions = {}): ChatSession {
  const normalizedRootPath = toNullable(rootPath?.trim())
  // 空间可组装（宪章 §2）：站点 URL/标题派生/目标模式能力位均查空间 descriptor，不再按枚举硬分派。
  const spaceDescriptor = getWorkspaceSpaceDescriptor(space)
  const normalizedBrowserSiteUrl = toNullable(normalizeBrowserDisplayUrl(browserSiteUrl))
  return {
    id,
    personId,
    folderId: toNullable(folderId?.trim()),
    title:
      title?.trim() ||
      (isSiteBoundSpace(space)
        ? deriveBrowserWorkspaceContextTitle(normalizedBrowserSiteUrl)
        : deriveWorkspaceContextTitle(normalizedRootPath, 'Workspace')),
    isMemberPinned: false,
    space,
    resourceView,
    rootPath: normalizedRootPath,
    browserSiteUrl: normalizedBrowserSiteUrl,
    goalMode: spaceDescriptor.supportsGoalMode ? goalMode : false,
    planMode,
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
  title = '',
}: {
  id?: string
  createdAt?: number
  title?: string
} = {}): ChatFolder {
  const normalizedTitle = title.trim()
  return {
    id,
    title: normalizedTitle,
    titleManuallyEdited: !!normalizedTitle,
    isPinned: false,
    sidebarOrder: null,
    archivedAt: null,
    archivedMembers: [],
    createdAt,
    updatedAt: createdAt,
    memberSessionIds: [],
    activeMemberSessionId: '',
  }
}

export interface CreateSessionOptions {
  id?: string
  personId?: LooseOptional<string>
  /** 所属 folder id；省略时默认 = 该会话自身 id（自成一个 folder，主要用于测试/独立成员）。 */
  folderId?: LooseOptional<string>
  /** 工作区名称；省略时由 space/projectRef 派生（系统→Workspace，项目→repo 名，浏览器→站点）。 */
  title?: LooseOptional<string>
  createdAt?: number
  selectedModel?: string
  selectedProvider?: LooseOptional<ChatProviderId>
  goalMode?: boolean
  planMode?: boolean
  /** 工作区创建即固定。无 projectRef 即 System。 */
  space?: WorkspaceSpaceKindValue
  resourceView?: ChatSession['resourceView']
  projectRef?: LooseOptional<string>
  browserSiteUrl?: LooseOptional<string>
}

/** 创建一个工作区固定的成员会话（ChatSession）。 */
export function createSession(options: CreateSessionOptions = {}): ChatSession {
  const id = options.id ?? genSessionId()
  const folderId = options.folderId === null ? null : (toNullable(options.folderId?.trim()) ?? id)
  return createWorkspaceContext({
    id,
    personId: options.personId ?? null,
    folderId,
    title: toOptional(options.title),
    space: options.space ?? WorkspaceSpaceKind.System,
    resourceView: options.resourceView,
    rootPath: options.projectRef,
    browserSiteUrl: options.browserSiteUrl,
    goalMode: !!options.goalMode,
    planMode: !!options.planMode,
    selectedProvider: toNullable(options.selectedProvider),
    selectedModel: options.selectedModel ?? '',
    createdAt: options.createdAt ?? Date.now(),
    updatedAt: options.createdAt ?? Date.now(),
  })
}

interface CreateFreshSessionOptions {
  id?: string
  createdAt?: number
  goalMode?: boolean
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
  goalMode = false,
  projectRef = null,
  title,
  space = toNullable(projectRef?.trim()) ? WorkspaceSpaceKind.Project : WorkspaceSpaceKind.System,
}: CreateFreshSessionOptions = {}): { folder: ChatFolder; session: ChatSession } {
  const folder = createFolder({ id, createdAt })
  const session = createSession({
    folderId: folder.id,
    createdAt,
    goalMode,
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
