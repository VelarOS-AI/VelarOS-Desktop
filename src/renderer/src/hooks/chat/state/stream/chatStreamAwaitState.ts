import type {
  StreamAwaitingConfirmationPayload,
  StreamAwaitingInputPayload,
} from '@velaros-ai/agent/protocol'
import { isEmpty, toNullable } from '@velaros-ai/core'

import type { ChatSession } from '@hooks/chat'

import { appendAssistantFeedbackMessage, genId } from '../session/chatSessionState'

import {
  appendSessionTrace,
  type ChatStreamSessionUpdateResult,
  createStoppedSession,
  getRunMarkerTurnMeta,
  setLastAssistantMessageRunMarker,
} from './chatStreamRuntime.shared'

function appendAwaitingUserActionCardMessages(
  session: ChatSession,
  payload: StreamAwaitingConfirmationPayload
): ChatSession['messages'] {
  const cards = payload.userActionCards ?? []
  if (isEmpty(cards)) return session.messages

  const existingCardIds = new Set(
    session.messages.flatMap((message) =>
      message.blocks.flatMap((block) => (block.type === 'user-action-card' ? [block.card.id] : []))
    )
  )
  const newCards = cards.filter((card) => card.id && !existingCardIds.has(card.id))
  if (isEmpty(newCards)) return session.messages

  const newCardBlocks = newCards.map((card) => ({
    type: 'user-action-card' as const,
    card,
  }))
  const lastAssistantMessageIndex = session.messages.findLastIndex(
    (message) => message.role === 'assistant'
  )
  if (lastAssistantMessageIndex < 0)
    return [
      ...session.messages,
      {
        id: genId(),
        role: 'assistant',
        blocks: newCardBlocks,
        timestamp: Date.now(),
      },
    ]

  return session.messages.map((message, index) =>
    index === lastAssistantMessageIndex
      ? {
          ...message,
          blocks: [...message.blocks, ...newCardBlocks],
        }
      : message
  )
}

export function applyAwaitingConfirmationState(
  session: ChatSession,
  payload: StreamAwaitingConfirmationPayload
): ChatStreamSessionUpdateResult {
  const summary = payload.confirmationMessage
  const turnMeta = getRunMarkerTurnMeta(session, 'awaiting-confirmation')

  return {
    shouldStopStreaming: true,
    session: appendSessionTrace(
      setLastAssistantMessageRunMarker(
        createStoppedSession(
          {
            ...session,
            messages: appendAwaitingUserActionCardMessages(session, payload),
          },
          {
            status: 'awaiting-confirmation',
            teamPhase: 'waiting-confirmation',
            activeTurn: null,
            lastError: null,
            awaitingConfirmationId: payload.confirmationId,
            awaitingConfirmationExecutionId:
              payload.executionId ?? session.runtime.awaitingConfirmationExecutionId,
            awaitingConfirmationMessage:
              payload.confirmationMessage ?? session.runtime.awaitingConfirmationMessage,
            awaitingConfirmationDetail: toNullable(payload.confirmationDetail),
            awaitingConfirmationUserActionCards: payload.userActionCards ?? [],
          }
        ),
        'awaiting-confirmation',
        summary,
        turnMeta
      ),
      'awaiting-confirmation',
      {
        summary,
      }
    ),
  }
}

export function applyAwaitingInputState(
  session: ChatSession,
  payload: StreamAwaitingInputPayload
): ChatStreamSessionUpdateResult {
  const summary = payload.question
  const turnMeta = getRunMarkerTurnMeta(session, 'awaiting-input')
  const nextSession = createStoppedSession(session, {
    status: 'awaiting-input',
    teamPhase: 'waiting-confirmation',
    activeTurn: null,
    lastError: null,
    awaitingInputExecutionId: payload.executionId ?? session.runtime.awaitingInputExecutionId,
    awaitingInputQuestion: payload.question ?? session.runtime.awaitingInputQuestion,
  })

  return {
    shouldStopStreaming: true,
    session: appendSessionTrace(
      setLastAssistantMessageRunMarker(
        {
          ...nextSession,
          messages: summary
            ? appendAssistantFeedbackMessage(session.messages, summary)
            : session.messages,
        },
        'awaiting-input',
        summary,
        turnMeta
      ),
      'awaiting-input',
      {
        summary,
      }
    ),
  }
}
