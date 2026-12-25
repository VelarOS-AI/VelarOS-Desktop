import { isConversationTurnInputMessage } from '@velaros/ipc/protocol'

import { type ChatSession } from '@/hooks/chat/runtime/hooks/useChat/index'
import { type ChatMessage } from '@/hooks/chat/runtime/models/chatTypes'

import { getRunMarkerTurnMeta } from '../stream/chatStreamRuntime.shared'

import { createRuntimeState } from './chatSessionFactories'
import {
  appendAssistantFeedbackMessage,
  buildAssistantFailureMessage,
  deriveSessionTitle,
} from './chatSessionMessageState'
import { appendTraceEvent, createTraceEvent } from './chatSessionTraceState'

function applySendStartToSession(session: ChatSession, summary: string): ChatSession {
  const startedAt = Date.now()

  return {
    ...session,
    updatedAt: startedAt,
    isStreaming: true,
    runtime: {
      ...createRuntimeState(),
      status: 'running',
      taskActivity: null,
      teamPhase: 'creating-task',
      usageTelemetry: session.runtime.usageTelemetry,
      lastCompactionAt: session.runtime.lastCompactionAt,
      lastContextUsageEstimate: session.runtime.lastContextUsageEstimate,
      lastRunStartedAt: session.runtime.lastRunStartedAt ?? startedAt,
      pendingSubmissionId: session.runtime.pendingSubmissionId,
      pendingSubmissionStopRequested: session.runtime.pendingSubmissionStopRequested,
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
        ...session,
        title:
          !session.titleManuallyEdited &&
          !session.messages.some(isConversationTurnInputMessage) &&
          !session.messagePaging?.totalCount
            ? deriveSessionTitle([userMessage])
            : session.title,
        messages: [...session.messages, userMessage],
      }

  return {
    ...baseSession,
    updatedAt: startedAt,
    isStreaming: true,
    runtime: {
      ...baseSession.runtime,
      status: 'running',
      taskActivity: null,
      teamPhase: 'creating-task',
      activeTurn: null,
      lastError: null,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetry: null,
      awaitingConfirmationId: null,
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingInputExecutionId: null,
      awaitingInputQuestion: null,
      lastRunStartedAt: startedAt,
      pendingSubmissionId: userMessage.id,
      pendingSubmissionStopRequested: false,
      goalStatus: undefined,
      unmatchedAppliedInputIds: [],
      lastRunFinishedAt: null,
    },
  }
}

function applyGuidanceAcceptedToSession(session: ChatSession, message: ChatMessage): ChatSession {
  const applied = !!session.runtime.unmatchedAppliedInputIds?.includes(message.id)
  const paused = !!session.runtime.unmatchedPausedInputIds?.includes(message.id)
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

/** 交回回答后运行接着跑：会话回到运行态，等回答的状态清掉；回答本身由主进程写上交互卡。 */
function applyInteractionAnswerToSession(session: ChatSession): ChatSession {
  return {
    ...session,
    isStreaming: true,
    updatedAt: Date.now(),
    runtime: {
      ...session.runtime,
      status: 'running',
      teamPhase: 'executing',
      lastError: null,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetry: null,
      awaitingConfirmationId: null,
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingInputExecutionId: null,
      awaitingInputQuestion: null,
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
      connectionRetry: null,
      lastRunFinishedAt: Date.now(),
      awaitingConfirmationId: null,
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
  applyExecutionFailureToSession,
  applyGuidanceAcceptedToSession,
  applyInteractionAnswerToSession,
  applyOptimisticUserMessageToSession,
  applySendStartToSession,
}
