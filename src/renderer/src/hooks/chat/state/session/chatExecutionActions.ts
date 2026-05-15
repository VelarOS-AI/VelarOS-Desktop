import type { ChatMessage } from '@shared/types'
import type { ChatSession } from '@hooks/chat'

import { getRunMarkerTurnMeta } from '../stream/chatStreamRuntime.shared'

import {
  appendAssistantFeedbackMessage,
  appendTraceEvent,
  buildAssistantFailureMessage,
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
      teamPhase: 'understanding',
      isContextCompacting: false,
      lastContextCompactionAt: null,
      lastError: null,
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

function applySendStartToSession(
  session: ChatSession,
  nextMessages: ChatMessage[],
  summary: string
): ChatSession {
  return {
    ...session,
    title: deriveSessionTitle(nextMessages),
    updatedAt: Date.now(),
    messages: nextMessages,
    isStreaming: true,
    executionGraph: null,
    workerThreads: [],
    runtime: {
      status: 'running',
      teamPhase: 'understanding',
      activeTurn: null,
      completedTurns: 0,
      isContextCompacting: false,
      contextCompaction: {
        status: 'idle',
        trigger: null,
        requestedAt: null,
        startedAt: null,
        finishedAt: null,
        error: null,
      },
      lastContextCompactionAt: null,
      lastContextUsageEstimate: session.runtime.lastContextUsageEstimate,
      usageTelemetry: session.runtime.usageTelemetry,
      evidenceLedger: session.runtime.evidenceLedger,
      lastError: null,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetryMessage: null,
      lastRunStartedAt: Date.now(),
      lastRunFinishedAt: null,
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingInputExecutionId: null,
      awaitingInputQuestion: null,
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
