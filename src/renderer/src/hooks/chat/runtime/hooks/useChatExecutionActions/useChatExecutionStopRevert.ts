import type { AppLocale } from '@velaros/ipc/protocol'
import { isConversationTurnInputMessage } from '@velaros/ipc/protocol'
import { toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ConversationRewindPlan } from '@velaros-ai/ui/conversation'

import type { ProductConversationRevert } from '@shared/conversation/ProductConversation'
import { useMemoizedFn } from '@hooks/ahooks'
import { isChatSessionBusy } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import { getChatState } from '@hooks/chat/runtime/models/chatStore'
import { isChatStreamActive } from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatMessage, ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { readMessage } from '@/i18n'
import {
  buildRevertMessageText,
  buildRevertPlan,
  surveyRevertedMessages,
} from '@/utils/chat/chatHistoryRevert.utils'

import { getActiveSession } from '../../../state/session/chatSessionState'

interface UseChatExecutionStopRevertParams {
  locale: AppLocale
  interruptActiveStream: (
    summary: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => Promise<void>
}

/** 准备好的撤回：追加哪条用户消息，它撤回了哪几轮。 */
export interface PreparedChatRevert {
  text: string
  revertOf: ProductConversationRevert
}

function resolveTargetSession(sessionId?: LooseOptional<string>): ChatSession {
  const trimmed = toNullable(sessionId?.trim())

  return (
    (trimmed ? getChatState().sessions.find((session) => session.id === trimmed) : null) ??
    getActiveSession(getChatState())
  )
}

/** 从这条用户消息起到末尾就是撤回区间；只有起一轮的用户消息能作撤回点。 */
function revertedMessages(session: ChatSession, messageId: string): Nullable<ChatMessage[]> {
  const index = session.messages.findIndex((message) => message.id === messageId)
  if (index < 0 || !isConversationTurnInputMessage(session.messages[index])) return null
  return session.messages.slice(index)
}

export function useChatExecutionStopRevert({
  locale,
  interruptActiveStream,
}: UseChatExecutionStopRevertParams): {
  stopStreaming: (options?: { sessionId?: LooseOptional<string> }) => Promise<void>
  buildRevertPlanForMessage: (
    messageId: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => Nullable<ConversationRewindPlan>
  prepareRevert: (
    messageId: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => PreparedChatRevert
} {
  const stopStreaming = useMemoizedFn(
    (options?: { sessionId?: LooseOptional<string> }): Promise<void> => {
      return interruptActiveStream(readMessage(locale, 'chat.userStoppedRun'), options)
    }
  )

  /** 确认框打开那一刻同步算出「撤回几轮、有没有改动留在原样」；和真正撤回共用同一份清点。 */
  const buildRevertPlanForMessage = useMemoizedFn(
    (
      messageId: string,
      options?: { sessionId?: LooseOptional<string> }
    ): Nullable<ConversationRewindPlan> => {
      const messages = revertedMessages(resolveTargetSession(options?.sessionId), messageId)
      return messages ? buildRevertPlan(surveyRevertedMessages(messages)) : null
    }
  )

  /** 算出撤回消息；记录一条不删，发送走输入区的正常路径。 */
  const prepareRevert = useMemoizedFn(
    (messageId: string, options?: { sessionId?: LooseOptional<string> }): PreparedChatRevert => {
      const session = resolveTargetSession(options?.sessionId)
      if (isChatStreamActive(session.id) || isChatSessionBusy(session))
        throw new AppError('VALIDATION', readMessage(locale, 'chat.rewindWhileActive'))

      const messages = revertedMessages(session, messageId)
      if (!messages)
        throw new AppError('NOT_FOUND', readMessage(locale, 'chat.revertMessageNotFound'))

      const survey = surveyRevertedMessages(messages)
      return {
        text: buildRevertMessageText({ locale, from: messages[0], survey }),
        revertOf: { fromMessageId: messageId, turnCount: survey.turnCount },
      }
    }
  )

  return { stopStreaming, buildRevertPlanForMessage, prepareRevert }
}
