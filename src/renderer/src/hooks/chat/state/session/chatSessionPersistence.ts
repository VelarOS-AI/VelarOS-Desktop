import { DefaultSystemConfig } from '@shared/constants/config'
import type { ChatSessionWorkspacePayloadSnapshot } from '@shared/types'
import type {
  ChatSession,
  ChatSessionKind,
  ChatState,
  PersistedChatState,
  StoredChatSession,
} from '../../runtime/models/chatTypes'
import { createRuntimeState, createSession } from './chatSessionFactories'
import { deriveSessionTitle } from './chatSessionMessageState'
import {
  applyWorkspacePayloadSnapshotToSession,
  buildSessionWorkspacePayloadFingerprint,
  buildSessionWorkspacePayloadSnapshot,
  sanitizeSessionModelPayloads,
  sessionNeedsWorkspacePayloadHydration,
  stripSessionForStorage,
} from './chatSessionWorkspacePayloads'
import { persistSkeletonCache } from './chatSkeletonCache'

const CHAT_STORAGE_VERSION = 2
const CHAT_STORAGE_KEY = `velaros-desktop.chat.sessions.v${CHAT_STORAGE_VERSION}`
const CHAT_HOT_STATE_STORAGE_KEY = `velaros-desktop.chat.sessions.hot.v${CHAT_STORAGE_VERSION}`
const CHAT_HOT_STATE_TTL_MS = 5 * 60 * 1000

interface HotChatStateSnapshot {
  version: typeof CHAT_STORAGE_VERSION
  savedAt: number
  state: ChatState
}

function createInitialState(defaultTeamStrategy = DefaultSystemConfig.teamStrategy): ChatState {
  const initialSession = createSession(undefined, undefined, defaultTeamStrategy)
  return { sessions: [initialSession], activeSessionId: initialSession.id }
}

export function sortSessions(sessions: ChatSession[]): ChatSession[] {
  return [...sessions].sort((left, right) => right.updatedAt - left.updatedAt)
}

function normalizeSessionKind(value: unknown): ChatSessionKind {
  return value === 'dev' ? 'dev' : 'chat'
}

function isEphemeralRuntimeState(session: Pick<ChatSession, 'isStreaming' | 'runtime'>): boolean {
  return (
    session.runtime.status === 'running' ||
    session.runtime.status === 'awaiting-confirmation' ||
    session.runtime.status === 'awaiting-input' ||
    session.isStreaming
  )
}

function normalizeRestoredRuntime(
  session: Pick<ChatSession, 'isStreaming' | 'runtime'>
): ChatSession['runtime'] {
  const runtime = session.runtime
  const isEphemeralRuntime = isEphemeralRuntimeState(session)

  return {
    ...createRuntimeState(),
    ...runtime,
    status: isEphemeralRuntime ? 'idle' : runtime.status,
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

function restoreSession(session: StoredChatSession): ChatSession {
  return sanitizeSessionModelPayloads({
    ...session,
    kind: normalizeSessionKind(session.kind),
    title: session.title.trim() || deriveSessionTitle(session.messages),
    selectedModel: session.selectedModel.trim(),
    turnContexts: session.turnContexts ?? [],
    executionGraph: null,
    isStreaming: false,
    runtime: normalizeRestoredRuntime(session),
  }) as ChatSession
}

function normalizeHotSession(session: ChatSession): ChatSession {
  return sanitizeSessionModelPayloads({
    ...session,
    kind: normalizeSessionKind(session.kind),
    title: session.title.trim() || deriveSessionTitle(session.messages),
    selectedModel: session.selectedModel.trim(),
    turnContexts: session.turnContexts ?? [],
    executionGraph: session.executionGraph ?? null,
    isStreaming: false,
    runtime: normalizeRestoredRuntime(session),
  }) as ChatSession
}

function loadHotStateSnapshot(): ChatState | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') {
    return null
  }

  try {
    const raw = window.sessionStorage.getItem(CHAT_HOT_STATE_STORAGE_KEY)
    if (!raw) {
      return null
    }

    const snapshot = JSON.parse(raw) as HotChatStateSnapshot
    if (
      snapshot.version !== CHAT_STORAGE_VERSION ||
      !snapshot.state ||
      Date.now() - snapshot.savedAt > CHAT_HOT_STATE_TTL_MS
    ) {
      window.sessionStorage.removeItem(CHAT_HOT_STATE_STORAGE_KEY)
      return null
    }

    const sessions = sortSessions(snapshot.state.sessions.map(normalizeHotSession))
    if (!sessions.length) {
      return null
    }

    const hasActiveSession = sessions.some(
      (session) => session.id === snapshot.state.activeSessionId
    )

    return {
      sessions,
      activeSessionId: hasActiveSession ? snapshot.state.activeSessionId : sessions[0].id,
    }
  } catch {
    return null
  }
}

export function loadInitialState(
  defaultTeamStrategy = DefaultSystemConfig.teamStrategy
): ChatState {
  if (typeof window === 'undefined') {
    return createInitialState(defaultTeamStrategy)
  }

  const hotState = loadHotStateSnapshot()
  if (hotState) {
    return hotState
  }

  try {
    const raw = window.localStorage.getItem(CHAT_STORAGE_KEY)

    if (!raw) {
      return createInitialState(defaultTeamStrategy)
    }

    const parsed = JSON.parse(raw) as PersistedChatState
    const sessions =
      parsed.version === CHAT_STORAGE_VERSION
        ? sortSessions(parsed.sessions.map((session) => restoreSession(session)))
        : []

    if (!sessions.length) {
      return createInitialState(defaultTeamStrategy)
    }

    const hasActiveSession = sessions.some((session) => session.id === parsed.activeSessionId)

    return {
      sessions,
      activeSessionId: hasActiveSession ? parsed.activeSessionId : sessions[0].id,
    }
  } catch {
    return createInitialState(defaultTeamStrategy)
  }
}

export function persistHotState(state: ChatState): void {
  if (!import.meta.env.DEV || typeof window === 'undefined') {
    return
  }

  try {
    window.sessionStorage.setItem(
      CHAT_HOT_STATE_STORAGE_KEY,
      JSON.stringify({
        version: CHAT_STORAGE_VERSION,
        savedAt: Date.now(),
        state,
      } satisfies HotChatStateSnapshot)
    )
  } catch {
    // 忽略热更新快照失败，普通持久化仍会兜底。
  }
}

/**
 * localStorage 单 key 安全上限：3.5 MB。
 * Electron 默认 localStorage 配额 10 MB，留出余量给其他 key 和 sessionStorage。
 */
const LOCAL_STORAGE_SAFE_LIMIT_BYTES = 3.5 * 1024 * 1024
/** 超出上限时保留最近 N 个 session，裁掉最老的。 */
const MAX_PERSISTED_SESSIONS_ON_TRIM = 20

function buildPersistedChatState(state: ChatState): PersistedChatState {
  return {
    version: CHAT_STORAGE_VERSION,
    activeSessionId: state.activeSessionId,
    sessions: state.sessions.map(
      ({ executionGraph: _executionGraph, ...session }) =>
        stripSessionForStorage(session) as StoredChatSession
    ),
  }
}

export function persistState(state: ChatState): void {
  if (typeof window === 'undefined') {
    return
  }

  try {
    let payload = buildPersistedChatState(state)
    let json = JSON.stringify(payload)

    // 方案A：写入前检查大小，超限时裁剪最老的 session 作为安全网。
    if (json.length > LOCAL_STORAGE_SAFE_LIMIT_BYTES) {
      const trimmedSessions = [...payload.sessions]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, MAX_PERSISTED_SESSIONS_ON_TRIM)
      const hasActive = trimmedSessions.some((s) => s.id === payload.activeSessionId)
      payload = {
        ...payload,
        sessions: trimmedSessions,
        activeSessionId: hasActive ? payload.activeSessionId : (trimmedSessions[0]?.id ?? payload.activeSessionId),
      }
      json = JSON.stringify(payload)
    }

    window.localStorage.setItem(CHAT_STORAGE_KEY, json)
  } catch {
    // 忽略本地存储失败，避免影响聊天主流程
  }

  // 骨架缓存：与 persistState 同步写，非关键路径失败静默
  persistSkeletonCache(state)
}

export function getActiveSession(state: ChatState): ChatSession {
  return state.sessions.find((session) => session.id === state.activeSessionId) ?? state.sessions[0]
}

export function getMostRecentSessionByKind(
  state: ChatState,
  kind: ChatSessionKind
): ChatSession | null {
  return state.sessions.find((session) => session.kind === kind) ?? null
}

export function updateActiveSession(
  state: ChatState,
  updater: (session: ChatSession) => ChatSession
): ChatState {
  const activeSession = getActiveSession(state)
  const nextActiveSession = updater(activeSession)
  const sessions = sortSessions(
    state.sessions.map((session) => (session.id === activeSession.id ? nextActiveSession : session))
  )

  return {
    sessions,
    activeSessionId: nextActiveSession.id,
  }
}

export function buildPersistableSessionWorkspacePayloads(
  sessions: ChatSession[]
): ChatSessionWorkspacePayloadSnapshot[] {
  return sessions
    .filter((session) => !sessionNeedsWorkspacePayloadHydration(session))
    .map((session) => buildSessionWorkspacePayloadSnapshot(session))
}

export function buildSessionWorkspacePayloadStateFingerprint(sessions: ChatSession[]): string {
  return sessions
    .filter((session) => !sessionNeedsWorkspacePayloadHydration(session))
    .map((session) => buildSessionWorkspacePayloadFingerprint(session))
    .join('||')
}

export function hydrateSessionWorkspacePayload(
  session: ChatSession,
  snapshot: ChatSessionWorkspacePayloadSnapshot
): ChatSession {
  return applyWorkspacePayloadSnapshotToSession(session, snapshot)
}

export function hasPendingSessionWorkspacePayloadHydration(session: ChatSession): boolean {
  return sessionNeedsWorkspacePayloadHydration(session)
}
