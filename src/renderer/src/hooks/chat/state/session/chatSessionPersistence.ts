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
import { rendererIpc } from '@/ipc'

import type {
  ChatSession,
  ChatSessionKind,
  ChatState,
  ChatWorkerThread,
  StoredChatSession,
} from '../../runtime/models/chatTypes'

import { createRuntimeState, createSession } from './chatSessionFactories'
import { deriveSessionTitle } from './chatSessionMessageState'
import { sanitizeSessionModelPayloads } from './chatSessionWorkspacePayloads'

// ─── 分页常量 ─────────────────────────────────────────────────────────────────

/** 消息数 <= 此阈值时全量加载，超出则分页 */
export const MESSAGE_FULL_LOAD_THRESHOLD = 80
/** 大会话初始装载的末尾消息数 */
export const MESSAGE_INITIAL_WINDOW = 60
/** 每次向上翻页加载的消息数（实际对齐到轮次边界） */
export const MESSAGE_LOAD_CHUNK = 40

// ─── 工具函数 ─────────────────────────────────────────────────────────────────

export function sortSessions(sessions: ChatSession[]): ChatSession[] {
  return [...sessions].sort((left, right) => right.updatedAt - left.updatedAt)
}

function normalizeSessionKind(value: unknown): ChatSessionKind {
  return value === 'dev' ? 'dev' : 'chat'
}

function createInitialState(defaultTeamStrategy = DefaultSystemConfig.teamStrategy): ChatState {
  const initialSession = createSession(undefined, undefined, defaultTeamStrategy)
  return { sessions: [initialSession], activeSessionId: initialSession.id }
}

function normalizeRestoredRuntime(
  session: Pick<StoredChatSession, 'isStreaming' | 'runtime'>
): ChatSession['runtime'] {
  const runtime = session.runtime ?? createRuntimeState()
  const defaultRuntime = createRuntimeState()
  const isEphemeral =
    runtime.status === 'running' ||
    runtime.status === 'awaiting-confirmation' ||
    runtime.status === 'awaiting-input' ||
    session.isStreaming

  return {
    ...defaultRuntime,
    ...runtime,
    contextCompaction: {
      ...defaultRuntime.contextCompaction,
      ...runtime.contextCompaction,
      status:
        runtime.contextCompaction?.status === 'pending-after-run' ||
        runtime.contextCompaction?.status === 'compacting' ||
        runtime.contextCompaction?.status === 'auto-armed'
          ? 'idle'
          : (runtime.contextCompaction?.status ?? defaultRuntime.contextCompaction.status),
    },
    usageTelemetry: Array.isArray(runtime.usageTelemetry) ? runtime.usageTelemetry : [],
    evidenceLedger: Array.isArray(runtime.evidenceLedger) ? runtime.evidenceLedger : [],
    status: isEphemeral ? 'idle' : runtime.status,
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
    parentViewId: contextView.parentViewId ?? null,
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
      parentViewId: contextView.parentViewId ?? null,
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
  const views = activeView && !normalizedViews.some((view) => view.id === activeView.id)
    ? [...normalizedViews, activeView]
    : normalizedViews
  const maxViews = Number.isInteger(store.maxViews) && store.maxViews > 0 ? store.maxViews : 8

  return {
    activeViewId: activeView?.id ?? store.activeViewId ?? null,
    views: views.slice(-maxViews),
    maxViews,
  }
}

const StoredWorkerThreadOutputMaxChars = 8000

function normalizeStoredWorkerThreadOutput(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  return value.length > StoredWorkerThreadOutputMaxChars
    ? `${value.slice(0, StoredWorkerThreadOutputMaxChars - 4).trimEnd()}\n...`
    : value
}

function normalizeStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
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
      roleId: thread.roleId ?? null,
      phase: thread.phase ?? null,
      status: thread.status ?? null,
      workspaceTarget: thread.workspaceTarget ?? null,
      dag: normalizeStoredWorkerThreadDag(thread.dag),
      startedAt: typeof thread.startedAt === 'number' ? thread.startedAt : 0,
      updatedAt: typeof thread.updatedAt === 'number' ? thread.updatedAt : 0,
      output: normalizeStoredWorkerThreadOutput(thread.output),
      summary: typeof thread.summary === 'string' ? thread.summary : null,
      error: typeof thread.error === 'string' ? thread.error : null,
    }))
}

// ─── 磁盘恢复 ─────────────────────────────────────────────────────────────────

export function restoreSessionFromDisk(stored: StoredChatSession): ChatSession {
  const allMessages = (stored.messages ?? [])
  const totalCount = allMessages.length
  const needsPaging = totalCount > MESSAGE_FULL_LOAD_THRESHOLD

  let messages = allMessages
  let messagePaging: ChatSession['messagePaging'] = null

  if (needsPaging) {
    const naiveStart = Math.max(0, totalCount - MESSAGE_INITIAL_WINDOW)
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

  return sanitizeSessionModelPayloads({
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
}

// ─── 磁盘写入 ─────────────────────────────────────────────────────────────────

export function serializeSessionForDisk(session: ChatSession): string {
  const { executionGraph: _executionGraph, ...stored } = session
  return JSON.stringify(stored)
}

export function saveSessionToDisk(session: ChatSession): void {
  if (!rendererIpc.saveSessionState) return
  void rendererIpc.saveSessionState({
    sessionId: session.id,
    data: serializeSessionForDisk(session),
  })
}

export function saveSessionToDiskSync(session: ChatSession): void {
  if (!rendererIpc.saveSessionStateSync) return
  rendererIpc.saveSessionStateSync({
    sessionId: session.id,
    data: serializeSessionForDisk(session),
  })
}

// ─── 磁盘读取 ─────────────────────────────────────────────────────────────────

export async function loadAllSessionsFromDisk(
  _defaultTeamStrategy = DefaultSystemConfig.teamStrategy
): Promise<ChatState | null> {
  if (!rendererIpc.loadAllSessionStates) return null

  try {
    const result = await rendererIpc.loadAllSessionStates()
    if (!result.ok || !result.data.length) return null

    const sessions = result.data.flatMap(({ data }) => {
      try {
        return [restoreSessionFromDisk(JSON.parse(data) as StoredChatSession)]
      } catch (error) {
        Log.tag('chat-persistence').error('failed to parse session from disk', { error })
        return []
      }
    })

    if (!sessions.length) return null
    const sorted = sortSessions(sessions)
    return { sessions: sorted, activeSessionId: sorted[0].id }
  } catch (error) {
    Log.tag('chat-persistence').error('loadAllSessionsFromDisk failed', { error })
    return null
  }
}

// ─── 初始状态 ─────────────────────────────────────────────────────────────────

/** 启动时同步返回空初始状态；真正的数据由 loadAllSessionsFromDisk 异步填充。 */
export function loadInitialState(
  defaultTeamStrategy = DefaultSystemConfig.teamStrategy
): ChatState {
  return createInitialState(defaultTeamStrategy)
}

// ─── 以下供 useChat / useChatPersistence 等外部使用 ──────────────────────────

export function getActiveSession(state: ChatState): ChatSession {
  return state.sessions.find((s) => s.id === state.activeSessionId) ?? state.sessions[0]
}

export function getMostRecentSessionByKind(
  state: ChatState,
  kind: ChatSessionKind
): ChatSession | null {
  return state.sessions.find((s) => s.kind === kind) ?? null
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
  hasPendingSessionWorkspacePayloadHydration,
  hydrateSessionWorkspacePayload,
  sessionNeedsWorkspacePayloadHydration,
} from './chatSessionWorkspacePayloads'
