/**
 * chatSessionPersistence.ts — 聊天会话持久化
 *
 * 存储架构（简化后）：
 *
 *  磁盘文件（主进程，权威存储）
 *    - 每个 session 一个 chat-state-v1.json，存完整 StoredChatSession
 *    - 写入时机：streaming 结束时（异步）+ beforeunload 时（同步）
 *    - 读取时机：App 启动后异步批量加载
 *
 *  不再使用 localStorage / sessionStorage / warmup 缓存。
 */

import { DefaultSystemConfig } from '@shared/constants/config'
import type { WorkspaceAutoApprovalNotice } from '@shared/types'

import type {
  ChatSession,
  ChatSessionKind,
  ChatState,
  ChatWorkerThread,
  StickyDockItem,
  StoredChatSession,
} from '../../runtime/models/chatTypes'

import { createRuntimeState, createSession } from './chatSessionFactories'
import { deriveSessionTitle } from './chatSessionMessageState'
import { sanitizeSessionModelPayloads } from './chatSessionWorkspacePayloads'

// ─── 分页常量 ─────────────────────────────────────────────────────────────────

function getMessageFullLoadThreshold(): number {
  return 80
}

function getMessageInitialWindow(): number {
  return 60
}

function getMessageLoadChunk(): number {
  return 40
}

/** 消息数 <= 此阈值时全量加载，超出则分页 */
export const MESSAGE_FULL_LOAD_THRESHOLD = getMessageFullLoadThreshold()
/** 大会话初始装载的末尾消息数 */
export const MESSAGE_INITIAL_WINDOW = getMessageInitialWindow()
/** 每次向上翻页加载的消息数（实际对齐到轮次边界） */
export const MESSAGE_LOAD_CHUNK = getMessageLoadChunk()

// ─── 工具函数 ─────────────────────────────────────────────────────────────────

export function sortSessions(sessions: ChatSession[]): ChatSession[] {
  return [...sessions].sort((left, right) => right.updatedAt - left.updatedAt)
}

function normalizeSessionKind(value: unknown): ChatSessionKind {
  return value === 'dev' ? 'dev' : 'chat'
}

/** 启动时同步返回空初始状态；真正的数据由 loadAllSessionsFromDisk 异步填充。 */
export function createInitialState(defaultTeamStrategy = DefaultSystemConfig.teamStrategy): ChatState {
  const initialSession = createSession(undefined, undefined, defaultTeamStrategy)
  return { sessions: [initialSession], activeSessionId: initialSession.id }
}

type LegacyRuntimeSource = {
  workspaceAutoApprovalNotice?: LooseOptional<WorkspaceAutoApprovalNotice>
  stickyDockItems?: unknown
}

function sanitizeStickyDockItems(raw: unknown): StickyDockItem[] {
  if (!Array.isArray(raw)) {
    return []
  }

  const next: StickyDockItem[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const rec = item as Record<string, unknown>
    if (rec.kind === 'workspace-auto-approval' && typeof rec.id === 'string' && rec.notice) {
      const notice = rec.notice as WorkspaceAutoApprovalNotice
      if (typeof notice.id === 'string' && typeof notice.path === 'string') {
        next.push({
          kind: 'workspace-auto-approval',
          id: rec.id,
          createdAt: typeof rec.createdAt === 'number' ? rec.createdAt : notice.approvedAt,
          notice,
        })
      }
      continue
    }
    if (
      rec.kind === 'plan-update' &&
      typeof rec.id === 'string' &&
      typeof rec.summary === 'string'
    ) {
      next.push({
        kind: 'plan-update',
        id: rec.id,
        createdAt: typeof rec.createdAt === 'number' ? rec.createdAt : Date.now(),
        summary: rec.summary,
      })
    }
  }
  return next
}

function mergeStickyDockFromLegacySource(raw: LegacyRuntimeSource): StickyDockItem[] {
  let items = sanitizeStickyDockItems(raw.stickyDockItems)
  const legacy = raw.workspaceAutoApprovalNotice
  if (
    legacy &&
    typeof legacy.id === 'string' &&
    !items.some((entry) => entry.kind === 'workspace-auto-approval')
  ) {
    items = [
      ...items,
      {
        kind: 'workspace-auto-approval',
        id: `workspace-auto-approval:${legacy.id}`,
        createdAt: legacy.approvedAt,
        notice: legacy,
      },
    ]
  }
  return items
}

function normalizeRestoredRuntime(
  session: Pick<StoredChatSession, 'isStreaming' | 'runtime'>
): ChatSession['runtime'] {
  const rawRuntime = (session.runtime ?? createRuntimeState()) as LegacyRuntimeSource &
    Partial<ChatSession['runtime']>
  const defaultRuntime = createRuntimeState()
  const { workspaceAutoApprovalNotice: _legacy, ...runtimeSpread } = rawRuntime as LegacyRuntimeSource &
    Record<string, unknown>
  const stickyDockItems = mergeStickyDockFromLegacySource(rawRuntime)

  const isEphemeral =
    rawRuntime.status === 'running' ||
    rawRuntime.status === 'awaiting-confirmation' ||
    rawRuntime.status === 'awaiting-input' ||
    session.isStreaming

  return {
    ...defaultRuntime,
    ...(runtimeSpread as Partial<ChatSession['runtime']>),
    stickyDockItems,
    contextCompaction: {
      ...defaultRuntime.contextCompaction,
      ...rawRuntime.contextCompaction,
      status:
        rawRuntime.contextCompaction?.status === 'pending-after-run' ||
        rawRuntime.contextCompaction?.status === 'compacting' ||
        rawRuntime.contextCompaction?.status === 'auto-armed'
          ? 'idle'
          : (rawRuntime.contextCompaction?.status ?? defaultRuntime.contextCompaction.status),
    },
    usageTelemetry: Array.isArray(rawRuntime.usageTelemetry) ? rawRuntime.usageTelemetry : [],
    evidenceLedger: Array.isArray(rawRuntime.evidenceLedger) ? rawRuntime.evidenceLedger : [],
    status: isEphemeral ? 'idle' : rawRuntime.status ?? defaultRuntime.status,
    activeTurn: null,
    isContextCompacting: false,
    connectionRetryAttempt: null,
    connectionRetryMaxAttempts: null,
    connectionRetryMessage: null,
    awaitingConfirmationExecutionId: null,
    awaitingConfirmationMessage: null,
    awaitingInputExecutionId: null,
    awaitingInputQuestion: null,
  }
}

function normalizeRestoredContextView(
  contextView: StoredChatSession['contextView']
): ChatSession['contextView'] {
  if (!contextView) {
    return null
  }

  const pipeline = contextView.pipeline ?? {
    profile: contextView.trigger === 'manual' ? 'manual-aggressive' : 'auto-conservative',
    stages: [],
    budgetLanes: [],
    notes: ['Restored legacy compacted view without pipeline metadata.'],
  }
  const sourceGraph = contextView.sourceGraph ?? {
    sessionId: contextView.sessionId,
    capturedAt: contextView.createdAt,
    sources: [
      {
        kind: 'visible-transcript' as const,
        count: contextView.sourceMessageCount,
        label: 'Visible chat transcript',
      },
    ],
  }
  const usageSource = contextView.usageSource ?? 'local-estimate'
  return {
    ...contextView,
    parentViewId: (isPresent(contextView.parentViewId) ? contextView.parentViewId : null),
    sourceGraph,
    evidenceLedger: contextView.evidenceLedger ?? [],
    retrievalHandles: contextView.retrievalHandles ?? [],
    debugTrace: contextView.debugTrace ?? [],
    pipeline,
    protectedEvidenceIds: contextView.protectedEvidenceIds ?? [],
    droppedRanges: contextView.droppedRanges ?? [],
    tokenStats: contextView.tokenStats ?? {
      before: contextView.estimatedBefore,
      after: contextView.estimatedAfter,
      source: usageSource,
      confidence: usageSource === 'local-estimate' ? 'low' : 'high',
    },
    rollbackMeta: contextView.rollbackMeta ?? {
      parentViewId: (isPresent(contextView.parentViewId) ? contextView.parentViewId : null),
      sourceMessageCount: contextView.sourceMessageCount,
      sourceLastMessageId: contextView.sourceLastMessageId,
      sourceLastMessageTimestamp: contextView.sourceLastMessageTimestamp,
      canRollback: !!contextView.parentViewId,
      invalidationReasons: [],
    },
  }
}

function createEmptyContextViewStore(): ChatSession['contextViewStore'] {
  return {
    activeViewId: null,
    views: [],
    maxViews: 8,
  }
}

function normalizeRestoredContextViewStore(
  stored: StoredChatSession,
  activeView: ChatSession['contextView']
): ChatSession['contextViewStore'] {
  const store = stored.contextViewStore ?? createEmptyContextViewStore()
  const normalizedViews = (Array.isArray(store.views) ? store.views : [])
    .map((view) => normalizeRestoredContextView(view))
    .filter((view): view is NonNullable<ChatSession['contextView']> => !!view)
  const views =
    activeView && !normalizedViews.some((view) => view.id === activeView.id)
      ? [...normalizedViews, activeView]
      : normalizedViews
  const maxViews = Number.isInteger(store.maxViews) && store.maxViews > 0 ? store.maxViews : 8

  return {
    activeViewId: activeView?.id || store.activeViewId || null,
    views: views.slice(-maxViews),
    maxViews,
  }
}

const StoredWorkerThreadOutputMaxChars = 8000

function normalizeStoredWorkerThreadOutput(value: unknown) {
  if (typeof value !== 'string') {
    return null
  }

  return value.length > StoredWorkerThreadOutputMaxChars
    ? `${value.slice(0, StoredWorkerThreadOutputMaxChars - 4).trimEnd()}\n...`
    : value
}

function normalizeStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function normalizeStoredWorkerThreadDag(value: unknown): ChatWorkerThread['dag'] {
  if (!value || typeof value !== 'object') {
    return null
  }

  const candidate = value as Partial<NonNullable<ChatWorkerThread['dag']>>
  if (typeof candidate.nodeId !== 'string') {
    return null
  }

  const dependencySummaries = Array.isArray(candidate.dependencySummaries)
    ? candidate.dependencySummaries
        .map((entry) => {
          if (!entry || typeof entry !== 'object') {
            return null
          }
          const item = entry as { nodeId?: unknown; summary?: unknown }
          return typeof item.nodeId === 'string' && typeof item.summary === 'string'
            ? { nodeId: item.nodeId, summary: item.summary }
            : null
        })
        .filter((entry): entry is { nodeId: string; summary: string } => !!entry)
    : []

  return {
    nodeId: candidate.nodeId,
    inputs: normalizeStringArray(candidate.inputs),
    expectedOutputs: normalizeStringArray(candidate.expectedOutputs),
    dependencies: normalizeStringArray(candidate.dependencies),
    artifactSchema:
      typeof candidate.artifactSchema === 'string'
        ? candidate.artifactSchema
        : 'structured-task-result@v1',
    summaryPrompt: typeof candidate.summaryPrompt === 'string' ? candidate.summaryPrompt : '',
    dependencySummaries,
    latestSummary: typeof candidate.latestSummary === 'string' ? candidate.latestSummary : null,
  }
}

function normalizeStoredWorkerThreads(value: unknown): ChatWorkerThread[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .filter((thread): thread is Partial<ChatWorkerThread> & { threadId: string; title: string } => {
      if (!thread || typeof thread !== 'object') {
        return false
      }
      const candidate = thread as Partial<ChatWorkerThread>
      return typeof candidate.threadId === 'string' && typeof candidate.title === 'string'
    })
    .map((thread) => ({
      threadId: thread.threadId,
      taskId: typeof thread.taskId === 'string' ? thread.taskId : null,
      nodeId: typeof thread.nodeId === 'string' ? thread.nodeId : null,
      title: thread.title,
      roleId: (isPresent(thread.roleId) ? thread.roleId : null),
      phase: thread.phase || null,
      status: thread.status || null,
      workspaceTarget: thread.workspaceTarget || null,
      dag: normalizeStoredWorkerThreadDag(thread.dag),
      startedAt: typeof thread.startedAt === 'number' ? thread.startedAt : 0,
      updatedAt: typeof thread.updatedAt === 'number' ? thread.updatedAt : 0,
      output: normalizeStoredWorkerThreadOutput(thread.output),
      summary: typeof thread.summary === 'string' ? thread.summary : null,
      error: typeof thread.error === 'string' ? thread.error : null,
    }))
}

// ─── 工作区自动批准：从旧版消息块提升到 runtime，避免重复渲染与进入模型上下文 ───

function extractFirstWorkspaceAutoApprovalNotice(
  messages: ChatSession['messages']
): Nullable<WorkspaceAutoApprovalNotice> {
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'workspace-auto-approval') {
        return block.notice
      }
    }
  }
  return null
}

/**
 * 历史会话可能把 auto-approval 存在 assistant blocks 中；统一到 runtime 顶栏队列，并剥离消息。
 */
function liftWorkspaceAutoApprovalNoticeFromMessages(session: ChatSession): ChatSession {
  const lifted = extractFirstWorkspaceAutoApprovalNotice(session.messages)
  const nextMessages = session.messages.map((message) => ({
    ...message,
    blocks: message.blocks.filter((block) => block.type !== 'workspace-auto-approval'),
  }))

  const hasWorkspaceDock = session.runtime.stickyDockItems.some(
    (item) => item.kind === 'workspace-auto-approval'
  )

  if (hasWorkspaceDock) {
    return nextMessages === session.messages ? session : { ...session, messages: nextMessages }
  }

  if (!lifted) {
    return nextMessages === session.messages ? session : { ...session, messages: nextMessages }
  }

  const notice = lifted

  return {
    ...session,
    messages: nextMessages,
    runtime: {
      ...session.runtime,
      stickyDockItems: [
        ...session.runtime.stickyDockItems,
        {
          kind: 'workspace-auto-approval',
          id: `workspace-auto-approval:${notice.id}`,
          createdAt: notice.approvedAt,
          notice,
        },
      ],
    },
  }
}

// ─── 磁盘恢复 ─────────────────────────────────────────────────────────────────

export function restoreSessionFromDisk(stored: StoredChatSession): ChatSession {
  const allMessages = stored.messages ?? []
  const totalCount = allMessages.length
  const needsPaging = totalCount > getMessageFullLoadThreshold()

  let messages = allMessages
  let messagePaging: ChatSession['messagePaging'] = null

  if (needsPaging) {
    const naiveStart = Math.max(0, totalCount - getMessageInitialWindow())
    let alignedStart = naiveStart
    for (let i = naiveStart; i < totalCount; i++) {
      if (allMessages[i].role === 'user') {
        alignedStart = i
        break
      }
    }
    messages = allMessages.slice(alignedStart)
    messagePaging = { loadedFromIndex: alignedStart, totalCount }
  }
  const contextView = normalizeRestoredContextView(stored.contextView)

  return liftWorkspaceAutoApprovalNoticeFromMessages(
    sanitizeSessionModelPayloads({
      ...stored,
      kind: normalizeSessionKind(stored.kind),
      title: (stored.title ?? '').trim() || deriveSessionTitle(messages),
      selectedModel: (stored.selectedModel ?? '').trim(),
      turnContexts: stored.turnContexts ?? [],
      executionGraph: null,
      workerThreads: normalizeStoredWorkerThreads(stored.workerThreads),
      isStreaming: false,
      runtime: normalizeRestoredRuntime(stored),
      contextView,
      contextViewStore: normalizeRestoredContextViewStore(stored, contextView),
      messages,
      messagePaging,
      messageRunMarkers: stored.messageRunMarkers ?? [],
      trace: stored.trace ?? [],
      workspaceVersion: stored.workspaceVersion ?? 0,
    }) as ChatSession
  )
}

// ─── 磁盘序列化 ───────────────────────────────────────────────────────────────

export function serializeSessionForDisk(session: ChatSession): string {
  const { executionGraph: _executionGraph, ...stored } = session
  return JSON.stringify(stored)
}

export function getActiveSession(state: ChatState): ChatSession {
  return state.sessions.find((s) => s.id === state.activeSessionId) ?? state.sessions[0]
}

export function getMostRecentSessionByKind(
  state: ChatState,
  kind: ChatSessionKind
) {
  return state.sessions.find((s) => s.kind === kind) || null
}

export function updateActiveSession(
  state: ChatState,
  updater: (session: ChatSession) => ChatSession
): ChatState {
  const active = getActiveSession(state)
  const next = updater(active)
  return {
    sessions: sortSessions(state.sessions.map((s) => (s.id === active.id ? next : s))),
    activeSessionId: next.id,
  }
}

export {
  buildPersistableSessionWorkspacePayloads,
  buildSessionWorkspacePayloadStateFingerprint,
  applyWorkspacePayloadSnapshotToSession,
  sessionNeedsWorkspacePayloadHydration,
} from './chatSessionWorkspacePayloads'
