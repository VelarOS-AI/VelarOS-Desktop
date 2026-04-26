import { DefaultSystemConfig } from '@shared/constants/config'
import { TeamStrategyOrder } from '@shared/constants/team'
import type { ChatSessionWorkspacePayloadSnapshot } from '@shared/types'
import type {
  ChatMessageRunMarker,
  ChatMessageRunMarkerStatus,
  ChatMessageRunMarkerTurnKind,
  ChatSession,
  ChatState,
  PersistedChatState,
} from '../../runtime/chatTypes'
import { createRuntimeState, createSession } from './chatSessionFactories'
import { deriveSessionTitle } from './chatSessionMessageState'
import {
  applyWorkspacePayloadSnapshotToSession,
  buildSessionWorkspacePayloadFingerprint,
  buildSessionWorkspacePayloadSnapshot,
  sessionNeedsWorkspacePayloadHydration,
  stripSessionForStorage,
} from './chatSessionWorkspacePayloads'

const CHAT_STORAGE_KEY = 'velaros-desktop.chat.sessions.v1'
const ChatMessageRunMarkerStatusSet = new Set<ChatMessageRunMarkerStatus>([
  'completed',
  'aborted',
  'failed',
  'max-steps',
  'awaiting-confirmation',
  'awaiting-input',
])
const ChatMessageRunMarkerTurnKindSet = new Set<ChatMessageRunMarkerTurnKind>([
  'turn',
  'totalTurns',
])

function isMessageRunMarkerStatus(value: unknown): value is ChatMessageRunMarkerStatus {
  return (
    typeof value === 'string' &&
    ChatMessageRunMarkerStatusSet.has(value as ChatMessageRunMarkerStatus)
  )
}

function isMessageRunMarkerTurnKind(value: unknown): value is ChatMessageRunMarkerTurnKind {
  return (
    typeof value === 'string' &&
    ChatMessageRunMarkerTurnKindSet.has(value as ChatMessageRunMarkerTurnKind)
  )
}

export function sortSessions(sessions: ChatSession[]): ChatSession[] {
  return [...sessions].sort((left, right) => right.updatedAt - left.updatedAt)
}

function sanitizeSession(
  session: Omit<ChatSession, 'turnContexts' | 'executionGraph'> | ChatSession,
  defaultTeamStrategy = DefaultSystemConfig.teamStrategy
): ChatSession {
  const normalizedMessages = Array.isArray(session.messages) ? session.messages : []
  const assistantMessageIds = new Set(
    normalizedMessages
      .filter((message) => message?.role === 'assistant')
      .map((message) => message.id)
  )
  const normalizedRunMarkers = Array.isArray(
    (session as { messageRunMarkers?: unknown }).messageRunMarkers
  )
    ? ((session as { messageRunMarkers?: unknown }).messageRunMarkers as unknown[])
        .filter((marker): marker is ChatMessageRunMarker => {
          if (!marker || typeof marker !== 'object') {
            return false
          }

          const messageId = Reflect.get(marker, 'messageId')
          const status = Reflect.get(marker, 'status')
          const detail = Reflect.get(marker, 'detail')
          const turnCount = Reflect.get(marker, 'turnCount')
          const turnKind = Reflect.get(marker, 'turnKind')

          return (
            typeof messageId === 'string' &&
            assistantMessageIds.has(messageId) &&
            isMessageRunMarkerStatus(status) &&
            (detail === null || detail === undefined || typeof detail === 'string') &&
            (turnCount === null || turnCount === undefined || typeof turnCount === 'number') &&
            (turnKind === null || turnKind === undefined || isMessageRunMarkerTurnKind(turnKind))
          )
        })
        .reduce<ChatMessageRunMarker[]>((markers, marker) => {
          if (markers.some((entry) => entry.messageId === marker.messageId)) {
            return markers
          }

          markers.push({
            messageId: marker.messageId,
            status: marker.status,
            detail: marker.detail ?? null,
            turnCount:
              typeof marker.turnCount === 'number' && Number.isFinite(marker.turnCount)
                ? marker.turnCount
                : null,
            turnKind: marker.turnKind ?? null,
            timestamp:
              Number.isFinite(marker.timestamp)
                ? marker.timestamp
                : Date.now(),
          })

          return markers
        }, [])
    : []
  const legacyCompletedMessageIds = Array.isArray(
    (session as { completedMessageIds?: unknown }).completedMessageIds
  )
    ? ((session as { completedMessageIds?: unknown }).completedMessageIds as unknown[]).filter(
        (messageId): messageId is string =>
          typeof messageId === 'string' &&
          assistantMessageIds.has(messageId) &&
          !normalizedRunMarkers.some((marker) => marker.messageId === messageId)
      )
    : []
  const messageRunMarkers = [
    ...normalizedRunMarkers,
    ...legacyCompletedMessageIds.map((messageId) => ({
      messageId,
      status: 'completed' as const,
      detail: null,
      turnCount: null,
      turnKind: null,
      timestamp: Date.now(),
    })),
  ]
  const runtime = session.runtime ?? createRuntimeState()
  const isEphemeralRuntime =
    runtime.status === 'running' ||
    runtime.status === 'awaiting-confirmation' ||
    runtime.status === 'awaiting-input' ||
    session.isStreaming

  const normalizedTeamStrategy =

    TeamStrategyOrder.includes(session.teamStrategy as (typeof TeamStrategyOrder)[number])
      ? session.teamStrategy
      : defaultTeamStrategy

  return {
    ...session,
    title: session.title?.trim() || deriveSessionTitle(normalizedMessages),
    teamStrategy: normalizedTeamStrategy,
    selectedModel: session.selectedModel.trim(),
    workspaceVersion: session.workspaceVersion ?? 0,
    messages: normalizedMessages,
    messageRunMarkers,
    trace: Array.isArray(session.trace) ? session.trace : [],
    turnContexts: [],
    executionGraph: null,
    isStreaming: false,
    runtime: {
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
    },
  }
}

export function loadInitialState(
  defaultTeamStrategy = DefaultSystemConfig.teamStrategy
): ChatState {
  if (typeof window === 'undefined') {
    const initialSession = createSession(undefined, undefined, defaultTeamStrategy)
    return { sessions: [initialSession], activeSessionId: initialSession.id }
  }

  try {
    const raw = window.localStorage.getItem(CHAT_STORAGE_KEY)

    if (!raw) {
      const initialSession = createSession(undefined, undefined, defaultTeamStrategy)
      return { sessions: [initialSession], activeSessionId: initialSession.id }
    }

    const parsed = JSON.parse(raw) as PersistedChatState
    const sessions = sortSessions(
      (parsed.sessions ?? []).map((session) => sanitizeSession(session, defaultTeamStrategy))
    )

    if (!sessions.length) {
      const initialSession = createSession(undefined, undefined, defaultTeamStrategy)
      return { sessions: [initialSession], activeSessionId: initialSession.id }
    }

    const hasActiveSession = sessions.some((session) => session.id === parsed.activeSessionId)

    return {
      sessions,
      activeSessionId: hasActiveSession ? parsed.activeSessionId : sessions[0].id,
    }
  } catch {
    const initialSession = createSession(undefined, undefined, defaultTeamStrategy)
    return { sessions: [initialSession], activeSessionId: initialSession.id }
  }
}

export function persistState(state: ChatState): void {
  if (typeof window === 'undefined') {
    return
  }

  try {
    window.localStorage.setItem(
      CHAT_STORAGE_KEY,
      JSON.stringify({
        activeSessionId: state.activeSessionId,
        sessions: state.sessions.map(
          ({ turnContexts: _turnContexts, executionGraph: _executionGraph, ...session }) =>
            stripSessionForStorage(session)
        ),
      } satisfies PersistedChatState)
    )
  } catch {
    // 忽略本地存储失败，避免影响聊天主流程
  }
}

export function getActiveSession(state: ChatState): ChatSession {
  return state.sessions.find((session) => session.id === state.activeSessionId) ?? state.sessions[0]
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
