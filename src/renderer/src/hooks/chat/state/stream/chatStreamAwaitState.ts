import type {
  StreamAwaitingConfirmationPayload,
  StreamAwaitingInputPayload,
} from '@velaros/ipc/protocol'

import { type ChatSession } from '@/hooks/chat/runtime/hooks/useChat/index'

import {
  appendSessionTrace,
  type ChatStreamSessionUpdateResult,
  createStoppedSession,
  getRunMarkerTurnMeta,
  setLastAssistantMessageRunMarker,
} from './chatStreamRuntime.shared'

/**
 * 等回答的状态只管运行态与输入框：卡片本身由交互卡通知画在运行消息里，一句话的提问也在那张卡上，
 * 这里不再另起消息。
 */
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
        createStoppedSession(session, {
          status: 'awaiting-confirmation',
          teamPhase: 'waiting-confirmation',
          activeTurn: null,
          lastError: null,
          awaitingConfirmationId: payload.confirmationId,
          awaitingConfirmationExecutionId:
            payload.executionId ?? session.runtime.awaitingConfirmationExecutionId,
          awaitingConfirmationMessage:
            payload.confirmationMessage ?? session.runtime.awaitingConfirmationMessage,
        }),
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
      setLastAssistantMessageRunMarker(nextSession, 'awaiting-input', summary, turnMeta),
      'awaiting-input',
      {
        summary,
      }
    ),
  }
}
