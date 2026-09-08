import type {
  StreamAbortedPayload,
  StreamContextUsageEstimatePayload,
  StreamDonePayload,
  StreamPhasePayload,
  StreamReconnectingPayload,
  StreamRetryingTurnPayload,
  StreamTurnEndPayload,
  StreamTurnStartPayload,
  StreamUsageTelemetryPayload,
} from '@velaros-ai/agent/protocol'
import { isPresent, toNullable } from '@velaros-ai/core'

import type { ChatSession, ChatTraceEvent } from '@hooks/chat'

import {
  advanceLatestCheckpointToMessageBoundary,
  resolveAbsoluteMessageIndex,
} from '../session/conversationCheckpoints.pure'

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
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetryMessage: null,
    }),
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
    governance,
    timestamp,
  } = payload

  return {
    session: createRuntimeUpdatedSession(session, {
      lastContextUsageEstimate: {
        mediaTokenCoverage: payload.mediaTokenCoverage,
        mediaPartCount: payload.mediaPartCount,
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
        governance,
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
  // 重连总次数可缺席（服务商没给上限时是无限重连）：缺席即 null，不沿用上一次的上限——
  // 沿用会让 UI 显示「3/5」这种由两次不同重连拼出来的假进度。
  const maxAttempts = toNullable(payload.maxAttempts)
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
        connectionRetryAttempt: payload.attempt,
        connectionRetryMaxAttempts: maxAttempts,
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
  return applyReconnectingState(session, {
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
    verification: payload.verification,
    goalStatus: payload.goalStatus,
    status: getCompletedRuntimeStatus(session),
    teamPhase: 'completed',
    lastRunFinishedAt: session.runtime.lastRunFinishedAt ?? finishedAt,
  })
  const completedSessionBase =
    getCompletedRuntimeStatus(session) === 'completed'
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
      messageCount: resolveAbsoluteMessageIndex(
        completedSessionBase.messagePaging,
        completedSessionBase.messages.length
      ),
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
  const stoppedSession = createStoppedSession(session, {
    activeTurn: null,
    status: getCompletedRuntimeStatus(session),
    teamPhase: session.runtime.status === 'running' ? 'completed' : null,
    lastRunFinishedAt: session.runtime.lastRunFinishedAt ?? finishedAt,
  })

  return {
    ...stoppedSession,
    checkpoints: advanceLatestCheckpointToMessageBoundary(stoppedSession.checkpoints, {
      messageCount: resolveAbsoluteMessageIndex(
        stoppedSession.messagePaging,
        stoppedSession.messages.length
      ),
      cutoffTimestamp: finishedAt,
    }),
  }
}
