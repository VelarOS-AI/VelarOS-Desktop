import { isBlank } from '@velaros-ai/core'

import type { ChatMessage, ChatSession } from '@hooks/chat'
import { clearRestoredPendingInteraction } from '@utils/chat/chatSessionPendingInteraction.utils'

import { getRunMarkerTurnMeta } from '../stream/chatStreamRuntime.shared'

import {
  appendAssistantFeedbackMessage,
  appendTraceEvent,
  buildAssistantFailureMessage,
  createRuntimeState,
  createTraceEvent,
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
      lastContextUsageEstimate: null,
      lastError: null,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetryMessage: null,
      awaitingConfirmationId: null,
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingConfirmationUserActionCards: [],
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
    // member.title = 工作区身份名，保持不变；对话名由 folder 层按消息派生。
    updatedAt: startedAt,
    messages: nextMessages,
    isStreaming: true,
    executionGraph: null,
    workerThreads: [],
    runtime: {
      ...createRuntimeState(),
      status: 'running',
      teamPhase: 'creating-task',
      usageTelemetry: session.runtime.usageTelemetry,
      conversationCards: session.runtime.conversationCards,
      lastRunStartedAt: session.runtime.lastRunStartedAt ?? startedAt,
      pendingSubmissionId: session.runtime.pendingSubmissionId,
      pendingSubmissionStopRequested: session.runtime.pendingSubmissionStopRequested,
      verification: undefined,
      goalStatus: undefined,
      unmatchedAppliedInputIds: [],
    },
    trace: appendTraceEvent(
      session.trace,
      createTraceEvent('run-start', {
        summary,
      })
    ),
  }
}

function applyOptimisticUserMessageToSession(
  session: ChatSession,
  userMessage: ChatMessage
): ChatSession {
  const startedAt = Date.now()
  const baseSession = session.messages.some((message) => message.id === userMessage.id)
    ? session
    : {
        // member.title = 工作区身份名，保持不变；对话名由 folder 层按消息派生。
        ...session,
        messages: [...session.messages, userMessage],
      }

  return {
    ...baseSession,
    updatedAt: startedAt,
    isStreaming: true,
    executionGraph: null,
    workerThreads: [],
    runtime: {
      ...baseSession.runtime,
      status: 'running',
      teamPhase: 'creating-task',
      activeTurn: null,
      lastContextUsageEstimate: null,
      lastError: null,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetryMessage: null,
      awaitingConfirmationId: null,
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingConfirmationUserActionCards: [],
      awaitingInputExecutionId: null,
      awaitingInputQuestion: null,
      lastRunStartedAt: startedAt,
      pendingSubmissionId: userMessage.id,
      pendingSubmissionStopRequested: false,
      verification: undefined,
      goalStatus: undefined,
      unmatchedAppliedInputIds: [],
      lastRunFinishedAt: null,
    },
  }
}

function applyGuidanceAcceptedToSession(session: ChatSession, message: ChatMessage): ChatSession {
  const applied = session.runtime.unmatchedAppliedInputIds?.includes(message.id) ?? false
  const paused = session.runtime.unmatchedPausedInputIds?.includes(message.id) ?? false
  const runtime = {
    ...session.runtime,
    unmatchedAppliedInputIds: session.runtime.unmatchedAppliedInputIds?.filter(
      (id) => id !== message.id
    ),
    unmatchedPausedInputIds: session.runtime.unmatchedPausedInputIds?.filter(
      (id) => id !== message.id
    ),
  }
  const acceptedMessage: ChatMessage = {
    ...message,
    conversationKind: 'run-guidance',
    guidanceStatus: applied ? 'applied' : paused ? 'paused' : 'accepted',
  }
  const existingIndex = session.messages.findIndex((entry) => entry.id === message.id)

  if (existingIndex >= 0) {
    const existingMessage = session.messages[existingIndex]

    if (existingMessage.guidanceStatus === 'applied') return { ...session, runtime }

    return {
      ...session,
      updatedAt: Date.now(),
      runtime,
      messages: session.messages.map((entry, index) =>
        index === existingIndex
          ? {
              ...entry,
              conversationKind: 'run-guidance',
              guidanceStatus: acceptedMessage.guidanceStatus,
            }
          : entry
      ),
    }
  }

  return {
    ...session,
    updatedAt: Date.now(),
    runtime,
    messages: [...session.messages, acceptedMessage],
  }
}

function applyStalePendingInteractionNoticeToSession(
  session: ChatSession,
  message: string
): ChatSession {
  const cleared = clearRestoredPendingInteraction(session)
  const normalizedMessage = message.trim()

  if (isBlank(normalizedMessage)) return cleared

  return {
    ...cleared,
    updatedAt: Date.now(),
    messages: appendAssistantFeedbackMessage(
      cleared.messages,
      buildAssistantFailureMessage(normalizedMessage),
      'default'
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
      lastContextUsageEstimate: null,
      lastError: null,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetryMessage: null,
      awaitingConfirmationId: null,
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingConfirmationUserActionCards: [],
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
      lastError: message,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetryMessage: null,
      lastRunFinishedAt: Date.now(),
      awaitingConfirmationId: null,
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingConfirmationUserActionCards: [],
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
  applyGuidanceAcceptedToSession,
  applyOptimisticUserMessageToSession,
  applySendStartToSession,
  applyStalePendingInteractionNoticeToSession,
}
