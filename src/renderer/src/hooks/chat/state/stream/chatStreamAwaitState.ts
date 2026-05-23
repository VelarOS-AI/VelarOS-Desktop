import type {
  StreamAwaitingConfirmationPayload,
  StreamAwaitingInputPayload,
} from '@shared/types'
import type { ChatSession } from '@hooks/chat'

import { appendAssistantFeedbackMessage, genId } from '../session/chatSessionState'

import {
  appendSessionTrace,
  type ChatStreamSessionUpdateResult,
  createStoppedSession,
  getRunMarkerTurnMeta,
  setLastAssistantMessageRunMarker,
} from './chatStreamRuntime.shared'

function appendAwaitingUserActionCardMessage(
  session: ChatSession,
  payload: StreamAwaitingConfirmationPayload
): ChatSession['messages'] {
  const card = payload.userActionCard
  if (!card?.id) {
    return session.messages
  }

  const hasCard = session.messages.some((message) =>
    message.blocks.some((block) => block.type === 'user-action-card' && block.card.id === card.id)
  )
  if (hasCard) {
    return session.messages
  }

  return [
    ...session.messages,
    {
      id: genId(),
      role: 'assistant',
      blocks: [
        {
          type: 'user-action-card',
          card,
        },
      ],
      timestamp: Date.now(),
    },
  ]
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
            messages: appendAwaitingUserActionCardMessage(session, payload),
          },
          {
            status: 'awaiting-confirmation',
            teamPhase: 'waiting-confirmation',
            activeTurn: null,
            lastError: null,
            awaitingConfirmationExecutionId:
              payload.executionId ?? session.runtime.awaitingConfirmationExecutionId,
            awaitingConfirmationMessage:
              payload.confirmationMessage ?? session.runtime.awaitingConfirmationMessage,
            awaitingConfirmationUserActionCard:
              payload.userActionCard ?? session.runtime.awaitingConfirmationUserActionCard,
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
