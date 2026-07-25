import type { StreamErrorPayload } from '@velaros-ai/core/types'

import type { ChatSession } from '@hooks/chat'

import {
  appendAssistantFeedbackMessage,
  buildAssistantFailureMessage,
} from '../session/chatSessionState'

import {
  appendSessionTrace,
  type ChatStreamSessionUpdateResult,
  createStoppedSession,
  getRunMarkerTurnMeta,
  setLastAssistantMessageRunMarker,
} from './chatStreamRuntime.shared'
import { markRunningToolCallsFinishedOnInterrupt } from './chatStreamToolState'

export function applyErrorState(
  session: ChatSession,
  payload: StreamErrorPayload
): ChatStreamSessionUpdateResult {
  const message = payload.message
  const turnMeta = getRunMarkerTurnMeta(session, 'failed')
  const nextSession = createStoppedSession(session, {
    status: 'failed',
    teamPhase: null,
    activeTurn: null,
    lastError: payload.message ?? session.runtime.lastError,
    lastRunFinishedAt: Date.now(),
  })

  const traceSession = appendSessionTrace(
    setLastAssistantMessageRunMarker(
      {
        ...nextSession,
        messages: appendAssistantFeedbackMessage(
          session.messages,
          buildAssistantFailureMessage(message),
          'error'
        ),
      },
      'failed',
      message,
      turnMeta
    ),
    'error',
    {
      summary: message,
      error: payload.message,
    }
  )

  return {
    shouldStopStreaming: true,
    session: markRunningToolCallsFinishedOnInterrupt(
      traceSession,
      message ?? session.runtime.lastError ?? ''
    ),
  }
}

export function applyStreamErrorToSession(session: ChatSession, message: string): ChatSession {
  const turnMeta = getRunMarkerTurnMeta(session, 'failed')
  const nextSession = createStoppedSession(session, {
    status: 'failed',
    teamPhase: null,
    activeTurn: null,
    lastError: message,
    lastRunFinishedAt: Date.now(),
  })

  const traceSession = appendSessionTrace(
    setLastAssistantMessageRunMarker(
      {
        ...nextSession,
        messages: appendAssistantFeedbackMessage(
          session.messages,
          buildAssistantFailureMessage(message),
          'error'
        ),
      },
      'failed',
      message,
      turnMeta
    ),
    'error',
    {
      summary: message,
      error: message,
    }
  )

  return markRunningToolCallsFinishedOnInterrupt(traceSession, message ?? session.runtime.lastError ?? '')
}
