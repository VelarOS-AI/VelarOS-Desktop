import type {
  StreamAbortedPayload,
  StreamContextCompactionPayload,
  StreamDonePayload,
  StreamMaxStepsPayload,
  StreamPhasePayload,
  StreamReconnectingPayload,
  StreamTurnEndPayload,
  StreamTurnStartPayload,
} from '@shared/types'
import type { ChatSession } from '@/hooks/chat'
import {
  appendSessionTrace,
  createRuntimeUpdatedSession,
  createStoppedSession,
  getCompletedRuntimeStatus,
  getRunMarkerTurnMeta,
  setLastAssistantMessageRunMarker,
  type ChatStreamSessionUpdateResult,
} from './chatStreamRuntime.shared'
import { appendAssistantFeedbackMessage } from '../session/chatSessionState'

const USER_INITIATED_ABORT_MESSAGES = new Set([
  '用户停止了运行',
  '用户中止了当前运行',
  'The user stopped the current run',
])

function isUserInitiatedAbort(payload: StreamAbortedPayload): boolean {
  const normalizedMessage = payload.message.trim().replace(/[。.]$/, '')
  return USER_INITIATED_ABORT_MESSAGES.has(normalizedMessage)
}

export function applyPhaseState(
  session: ChatSession,
  payload: StreamPhasePayload
): ChatStreamSessionUpdateResult {
  return {
    session: createRuntimeUpdatedSession(session, {
      status: 'running',
      teamPhase: payload.teamPhase ?? session.runtime.teamPhase,
      isContextCompacting: false,
    }),
  }
}

export function applyContextCompactionState(
  session: ChatSession,
  payload: StreamContextCompactionPayload
): ChatStreamSessionUpdateResult {
  return {
    session: appendSessionTrace(
      createRuntimeUpdatedSession(session, {
        status: 'running',
        isContextCompacting: true,
        lastContextCompactionAt: Date.now(),
      }),
      'context-compaction',
      {
        turn: payload.turn,
        summary: undefined,
      }
    ),
  }
}

export function applyTurnStartState(
  session: ChatSession,
  payload: StreamTurnStartPayload
): ChatStreamSessionUpdateResult {
  return {
    session: appendSessionTrace(
      createRuntimeUpdatedSession(session, {
        status: 'running',
        teamPhase: 'executing',
        activeTurn: payload.turn ?? session.runtime.activeTurn,
        isContextCompacting: false,
        connectionRetryAttempt: null,
        connectionRetryMaxAttempts: null,
        connectionRetryMessage: null,
      }),
      'turn-start',
      {
        turn: payload.turn,
      }
    ),
  }
}

export function applyTurnEndState(
  session: ChatSession,
  payload: StreamTurnEndPayload
): ChatStreamSessionUpdateResult {
  return {
    session: appendSessionTrace(
      createRuntimeUpdatedSession(session, {
        teamPhase:
          session.runtime.teamPhase === 'executing' ? 'researching' : session.runtime.teamPhase,
        activeTurn: null,
        completedTurns: payload.turn ?? session.runtime.completedTurns,
        isContextCompacting: false,
        connectionRetryAttempt: null,
        connectionRetryMaxAttempts: null,
        connectionRetryMessage: null,
      }),
      'turn-end',
      {
        turn: payload.turn,
      }
    ),
  }
}

export function applyReconnectingState(
  session: ChatSession,
  payload: StreamReconnectingPayload
): ChatStreamSessionUpdateResult {
  const attempt = payload.attempt ?? session.runtime.connectionRetryAttempt ?? 1
  const maxAttempts =
    typeof payload.maxAttempts === 'number'
      ? payload.maxAttempts
      : payload.maxAttempts === null
        ? null
        : session.runtime.connectionRetryMaxAttempts
  const errorMessage = payload.message?.trim() || null

  return {
    session: appendSessionTrace(
      createRuntimeUpdatedSession(session, {
        status: 'running',
        isContextCompacting: false,
        connectionRetryAttempt: attempt,
        connectionRetryMaxAttempts: maxAttempts ?? null,
        connectionRetryMessage: errorMessage,
      }),
      'reconnecting',
      {
        turn: session.runtime.activeTurn ?? undefined,
        summary: errorMessage ?? undefined,
      }
    ),
  }
}

export function applyMaxStepsState(
  session: ChatSession,
  payload: StreamMaxStepsPayload
): ChatStreamSessionUpdateResult {
  const summary = payload.message ?? undefined
  const turnMeta = getRunMarkerTurnMeta(session, 'max-steps')

  return {
    shouldStopStreaming: true,
    session: appendSessionTrace(
      setLastAssistantMessageRunMarker(
        createStoppedSession(session, {
          status: 'max-steps',
          teamPhase: null,
          activeTurn: null,
          lastRunFinishedAt: Date.now(),
        }),
        'max-steps',
        summary,
        turnMeta
      ),
      'max-steps',
      {
        summary,
      }
    ),
  }
}

export function applyAbortedState(
  session: ChatSession,
  payload: StreamAbortedPayload
): ChatStreamSessionUpdateResult {
  const summary = payload.message ?? undefined
  const turnMeta = getRunMarkerTurnMeta(session, 'aborted')
  const feedbackMessage = isUserInitiatedAbort(payload)
    ? null
    : payload.message?.isBlank
      ? '运行已中止。若这不是你的主动操作，请把这次日志发给我继续排查。'
      : `运行已中止：${payload.message}`

  const stoppedSession = createStoppedSession(session, {
    status: 'aborted',
    teamPhase: null,
    activeTurn: null,
    lastError: payload.message ?? session.runtime.lastError,
    lastRunFinishedAt: Date.now(),
  })

  return {
    shouldStopStreaming: true,
    session: appendSessionTrace(
      setLastAssistantMessageRunMarker(
        feedbackMessage
          ? {
              ...stoppedSession,
              messages: appendAssistantFeedbackMessage(stoppedSession.messages, feedbackMessage),
            }
          : stoppedSession,
        'aborted',
        summary,
        turnMeta
      ),
      'aborted',
      {
        summary,
      }
    ),
  }
}

export function applyDoneState(
  session: ChatSession,
  payload: StreamDonePayload
): ChatStreamSessionUpdateResult {
  const turnMeta = getRunMarkerTurnMeta(session, 'completed')
  const stoppedSession = createStoppedSession(session, {
    activeTurn: null,
    status: getCompletedRuntimeStatus(session),
    teamPhase: 'completed',
    lastRunFinishedAt: session.runtime.lastRunFinishedAt ?? Date.now(),
  })
  const completedSession =
    stoppedSession.runtime.status === 'completed'
      ? setLastAssistantMessageRunMarker(
          stoppedSession,
          'completed',
          payload.message ?? undefined,
          turnMeta
        )
      : stoppedSession

  return {
    shouldStopStreaming: true,
    session: appendSessionTrace(completedSession, 'done', {
      summary: payload.message ?? undefined,
    }),
  }
}

export function applyStreamEndToSession(session: ChatSession): ChatSession {
  const turnMeta = getRunMarkerTurnMeta(session, 'completed')
  const stoppedSession = createStoppedSession(session, {
    activeTurn: null,
    status: getCompletedRuntimeStatus(session),
    teamPhase: session.runtime.status === 'running' ? 'completed' : null,
    lastRunFinishedAt: session.runtime.lastRunFinishedAt ?? Date.now(),
  })

  return stoppedSession.runtime.status === 'completed'
    ? setLastAssistantMessageRunMarker(stoppedSession, 'completed', null, turnMeta)
    : stoppedSession
}
