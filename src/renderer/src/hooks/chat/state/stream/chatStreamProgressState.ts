import type {
  StreamAbortedPayload,
  StreamContextCompactionPayload,
  StreamContextUsageEstimatePayload,
  StreamDonePayload,
  StreamPhasePayload,
  StreamReconnectingPayload,
  StreamRetryingTurnPayload,
  StreamTurnEndPayload,
  StreamTurnStartPayload,
  StreamUsageTelemetryPayload,
} from '@velaros/core/types'

import type { ChatSession, ChatTraceEvent } from '@hooks/chat'

import { advanceLatestCheckpointToMessageBoundary } from '../session/conversationCheckpoints.pure'

import {
  appendSessionTrace,
  type ChatStreamSessionUpdateResult,
  createRuntimeUpdatedSession,
  createStoppedSession,
  getCompletedRuntimeStatus,
  getRunMarkerTurnMeta,
  setLastAssistantMessageRunMarker,
} from './chatStreamRuntime.shared'
import { markRunningToolCallsFinishedOnInterrupt } from './chatStreamToolState'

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
  const now = Date.now()
  return {
    session: appendSessionTrace(
      createRuntimeUpdatedSession(session, {
        status: 'running',
        isContextCompacting: true,
        contextCompaction: {
          status: 'compacting',
          trigger: 'auto',
          requestedAt: session.runtime.contextCompaction.requestedAt,
          startedAt: now,
          finishedAt: null,
          error: null,
        },
        lastContextCompactionAt: now,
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
        contextCompaction:
          session.runtime.contextCompaction.status === 'compacting'
            ? {
                ...session.runtime.contextCompaction,
                status: 'completed',
                trigger: session.runtime.contextCompaction.trigger ?? 'auto',
                finishedAt: Date.now(),
                error: null,
              }
            : session.runtime.contextCompaction,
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

export function applyUsageTelemetryState(
  session: ChatSession,
  payload: StreamUsageTelemetryPayload
): ChatStreamSessionUpdateResult {
  const nextTelemetry = [
    ...session.runtime.usageTelemetry.filter(
      (entry) => !(entry.turn === payload.turn && entry.timestamp === payload.timestamp)
    ),
    payload,
  ].slice(-200)

  return {
    session: createRuntimeUpdatedSession(session, {
      usageTelemetry: nextTelemetry,
    }),
  }
}

export function applyContextUsageEstimateState(
  session: ChatSession,
  payload: StreamContextUsageEstimatePayload
): ChatStreamSessionUpdateResult {
  const {
    turn,
    model,
    estimatedTokens,
    estimatedChars,
    contextWindow,
    usableContextWindow,
    reservedOutputTokens,
    tokenPercent,
    payloadPercent,
    percent,
    source,
    pressureKind,
    ledger,
    zoneDiagnostics,
    reclaimAttempts,
    timestamp,
  } = payload

  return {
    session: createRuntimeUpdatedSession(session, {
      lastContextUsageEstimate: {
        turn,
        model,
        estimatedTokens,
        estimatedChars,
        contextWindow,
        usableContextWindow,
        reservedOutputTokens,
        tokenPercent,
        payloadPercent,
        percent,
        source,
        pressureKind,
        ledger,
        zoneDiagnostics,
        reclaimAttempts,
        timestamp,
      },
    }),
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
  const maxAttempts = isNumber(payload.maxAttempts)
      ? payload.maxAttempts
      : !isPresent(payload.maxAttempts)
        ? null
        : session.runtime.connectionRetryMaxAttempts
  const errorMessage = payload.message?.trim() || null

  const reconnectingTracePayload: Omit<ChatTraceEvent, 'id' | 'kind' | 'timestamp'> = {}
  if (isPresent(session.runtime.activeTurn)) {
    reconnectingTracePayload.turn = session.runtime.activeTurn
  }
  if (isPresent(errorMessage)) {
    reconnectingTracePayload.summary = errorMessage
  }

  return {
    session: appendSessionTrace(
      createRuntimeUpdatedSession(session, {
        status: 'running',
        isContextCompacting: false,
        connectionRetryAttempt: attempt,
        connectionRetryMaxAttempts: (toNullable(maxAttempts)),
        connectionRetryMessage: errorMessage,
      }),
      'reconnecting',
      reconnectingTracePayload,
    ),
  }
}

export function applyRetryingTurnState(
  session: ChatSession,
  payload: StreamRetryingTurnPayload
): ChatStreamSessionUpdateResult {
  const lastMessage = session.messages.last
  const nextSession =
    lastMessage?.role === 'assistant'
      ? {
          ...session,
          messages: session.messages.slice(0, -1),
          messageRunMarkers: session.messageRunMarkers.filter(
            (marker) => marker.messageId !== lastMessage.id
          ),
        }
      : session

  return applyReconnectingState(nextSession, {
    kind: 'reconnecting',
    attempt: payload.attempt,
    maxAttempts: payload.maxAttempts,
    message: payload.message,
  })
}

export function applyAbortedState(
  session: ChatSession,
  payload: StreamAbortedPayload
): ChatStreamSessionUpdateResult {
  const summary = payload.message
  const turnMeta = getRunMarkerTurnMeta(session, 'aborted')

  const stoppedSession = createStoppedSession(session, {
    status: 'aborted',
    teamPhase: null,
    activeTurn: null,
    lastError: payload.message ?? session.runtime.lastError,
    lastRunFinishedAt: Date.now(),
  })

  const traceSession = appendSessionTrace(
    setLastAssistantMessageRunMarker(stoppedSession, 'aborted', summary, turnMeta),
    'aborted',
    {
      summary,
    }
  )

  return {
    shouldStopStreaming: true,
    session: markRunningToolCallsFinishedOnInterrupt(
      traceSession,
      summary ?? session.runtime.lastError ?? ''
    ),
  }
}

export function applyDoneState(
  session: ChatSession,
  payload: StreamDonePayload
): ChatStreamSessionUpdateResult {
  const finishedAt = Date.now()
  const turnMeta = getRunMarkerTurnMeta(session, 'completed')
  const stoppedSession = createStoppedSession(session, {
    activeTurn: null,
    status: getCompletedRuntimeStatus(session),
    teamPhase: 'completed',
    lastRunFinishedAt: session.runtime.lastRunFinishedAt ?? finishedAt,
  })
  const completedSessionBase =
    stoppedSession.runtime.status === 'completed'
      ? setLastAssistantMessageRunMarker(
          stoppedSession,
          'completed',
          payload.message,
          turnMeta
        )
      : stoppedSession
  const completedSession = {
    ...completedSessionBase,
    checkpoints: advanceLatestCheckpointToMessageBoundary(completedSessionBase.checkpoints, {
      messageCount: completedSessionBase.messages.length,
      cutoffTimestamp: finishedAt,
    }),
  }

  const doneTracePayload: Omit<ChatTraceEvent, 'id' | 'kind' | 'timestamp'> = {}
  if (isPresent(payload.message)) {
    doneTracePayload.summary = payload.message
  }

  return {
    shouldStopStreaming: true,
    session: appendSessionTrace(completedSession, 'done', doneTracePayload),
  }
}

export function applyStreamEndToSession(session: ChatSession): ChatSession {
  const finishedAt = Date.now()
  const turnMeta = getRunMarkerTurnMeta(session, 'completed')
  const stoppedSession = createStoppedSession(session, {
    activeTurn: null,
    status: getCompletedRuntimeStatus(session),
    teamPhase: session.runtime.status === 'running' ? 'completed' : null,
    lastRunFinishedAt: session.runtime.lastRunFinishedAt ?? finishedAt,
  })

  const completedSession =
    stoppedSession.runtime.status === 'completed'
      ? setLastAssistantMessageRunMarker(stoppedSession, 'completed', null, turnMeta)
      : stoppedSession

  return {
    ...completedSession,
    checkpoints: advanceLatestCheckpointToMessageBoundary(completedSession.checkpoints, {
      messageCount: completedSession.messages.length,
      cutoffTimestamp: finishedAt,
    }),
  }
}
