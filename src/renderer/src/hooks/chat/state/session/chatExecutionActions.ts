import type { ChatMessage } from '@shared/types'
import type { ChatSession } from '@hooks/chat'

import { getRunMarkerTurnMeta } from '../stream/chatStreamRuntime.shared'

import {
  appendAssistantFeedbackMessage,
  appendTraceEvent,
  buildAssistantFailureMessage,
  createRuntimeState,
  createTraceEvent,
  deriveSessionTitle,
} from './chatSessionState'

function applyAwaitingInputSubmitToSession(
  session: ChatSession,
  userMessage: ChatMessage
): ChatSession {
  return {
    ...session,
    updatedAt: Date.now(),
    messages: [...session.messages, userMessage],
    isStreaming: true,
    executionGraph: null,
    runtime: {
      ...session.runtime,
      status: 'running',
      teamPhase: 'creating-task',
      isContextCompacting: false,
      lastContextCompactionAt: null,
      lastError: null,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetryMessage: null,
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingConfirmationUserActionCard: null,
      awaitingInputExecutionId: null,
      awaitingInputQuestion: null,
    },
  }
}

function applySendStartToSession(
  session: ChatSession,
  nextMessages: ChatMessage[],
  summary: string
): ChatSession {
  const startedAt = Date.now()

  return {
    ...session,
    title: deriveSessionTitle(nextMessages),
    updatedAt: startedAt,
    messages: nextMessages,
    isStreaming: true,
    executionGraph: null,
    workerThreads: [],
    runtime: {
      ...createRuntimeState(),
      status: 'running',
      teamPhase: 'creating-task',
      lastContextUsageEstimate: session.runtime.lastContextUsageEstimate,
      usageTelemetry: session.runtime.usageTelemetry,
      evidenceLedger: session.runtime.evidenceLedger,
      stickyDockItems: session.runtime.stickyDockItems,
      lastRunStartedAt: startedAt,
    },
    trace: appendTraceEvent(
      session.trace,
      createTraceEvent('run-start', {
        summary,
      })
    ),
  }
}

function applyConfirmationResolveToSession(session: ChatSession): ChatSession {
  return {
    ...session,
    isStreaming: true,
    updatedAt: Date.now(),
    executionGraph: null,
    runtime: {
      ...session.runtime,
      status: 'running',
      teamPhase: 'executing',
      isContextCompacting: false,
      lastContextCompactionAt: null,
      lastError: null,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetryMessage: null,
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingConfirmationUserActionCard: null,
    },
  }
}

function applyExecutionFailureToSession(session: ChatSession, message: string): ChatSession {
  const nextMessages = appendAssistantFeedbackMessage(
    session.messages,
    buildAssistantFailureMessage(message),
    'error'
  )
  const turnMeta = getRunMarkerTurnMeta(session, 'failed')
  const lastAssistantMessage = [...nextMessages]
    .reverse()
    .find((entry) => entry.role === 'assistant')
  const nextMarkers = lastAssistantMessage
    ? [
        ...session.messageRunMarkers.filter(
          (marker) => marker.messageId !== lastAssistantMessage.id
        ),
        {
          messageId: lastAssistantMessage.id,
          status: 'failed' as const,
          detail: message,
          turnCount: turnMeta.turnCount,
          turnKind: turnMeta.turnKind,
          timestamp: Date.now(),
        },
      ]
    : session.messageRunMarkers

  return {
    ...session,
    isStreaming: false,
    updatedAt: Date.now(),
    messages: nextMessages,
    messageRunMarkers: nextMarkers,
    runtime: {
      ...session.runtime,
      status: 'failed',
      teamPhase: null,
      activeTurn: null,
      isContextCompacting: false,
      lastContextCompactionAt: null,
      lastError: message,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetryMessage: null,
      lastRunFinishedAt: Date.now(),
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingConfirmationUserActionCard: null,
      awaitingInputExecutionId: null,
      awaitingInputQuestion: null,
    },
    trace: appendTraceEvent(
      session.trace,
      createTraceEvent('error', {
        summary: message,
        error: message,
      })
    ),
  }
}

export {
  applyAwaitingInputSubmitToSession,
  applyConfirmationResolveToSession,
  applyExecutionFailureToSession,
  applySendStartToSession,
}
