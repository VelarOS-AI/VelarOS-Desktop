import type { AppLocale } from '@velaros/ipc/protocol'
import { toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ConversationRewindPlan } from '@velaros-ai/ui/conversation'

import { useMemoizedFn } from '@hooks/ahooks'
import { persistRewoundChatSessionToDiskNow } from '@hooks/chat/runtime/hooks/useChatPersistence'
import { isChatSessionBusy } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import { getChatState, updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import { isChatStreamActive } from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatMessage, ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { readMessage } from '@/i18n'
import {
  buildRewindPlan,
  resolveRewindFidelity,
  resolveRewindFileCapability,
  surveyRewindRemoval,
} from '@/utils/chat/chatHistoryRewind.utils'
import { buildRewindNoticeText } from '@/utils/chat/chatRewindNotice.utils'

import { createSystemNoticeMessage } from '../../../state/session/chatSessionFactories'
import {
  getActiveSession,
  rewindSessionWorkspaceContextBeforeMessage,
} from '../../../state/session/chatSessionState'

interface UseChatExecutionStopRewindParams {
  locale: AppLocale
  pendingClientRequestRef: { current: any }
  interruptActiveStream: (summary: string, options?: { sessionId?: LooseOptional<string> }) => Promise<void>
  bumpConversationVersion: () => void
}

function resolveTargetSession(sessionId?: LooseOptional<string>): ChatSession {
  const trimmed = toNullable(sessionId?.trim())

  return (
    (trimmed ? getChatState().sessions.find((session) => session.id === trimmed) : null) ??
    getActiveSession(getChatState())
  )
}

export function useChatExecutionStopRewind({
  locale,
  pendingClientRequestRef,
  interruptActiveStream,
  bumpConversationVersion,
}: UseChatExecutionStopRewindParams): {
  stopStreaming: (options?: { sessionId?: LooseOptional<string> }) => Promise<void>
  buildRewindPlanForMessage: (
    messageId: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => Nullable<ConversationRewindPlan>
  rewindToMessage: (
    messageId: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => Promise<Nullable<ChatMessage>>
} {
  const stopStreaming = useMemoizedFn((options?: { sessionId?: LooseOptional<string> }): Promise<void> => {
    return interruptActiveStream(readMessage(locale, 'chat.userStoppedRun'), options)
  })

  /**
   * 回溯预览：确认框打开那一刻同步算出「这次会移除什么、有没有改过的文件留在原样」。
   *
   * 与真正执行回溯共用同一对纯函数（survey + capability），所以弹窗上写的和实际发生的不会分家。
   */
  const buildRewindPlanForMessage = useMemoizedFn(
    (
      messageId: string,
      options?: { sessionId?: LooseOptional<string> }
    ): Nullable<ConversationRewindPlan> => {
      const session = resolveTargetSession(options?.sessionId)
      const preview = rewindSessionWorkspaceContextBeforeMessage(session, session.id, messageId)
      if (!preview) return null

      const survey = surveyRewindRemoval(preview.removedMessages)

      return buildRewindPlan({
        survey,
        files: resolveRewindFileCapability({
          space: session.space,
          changedFilePaths: survey.changedFilePaths,
          toolCallCount: survey.toolCallCount,
        }),
      })
    }
  )

  const rewindToMessage = useMemoizedFn(
    async (
      messageId: string,
      options?: { sessionId?: LooseOptional<string> }
    ): Promise<Nullable<ChatMessage>> => {
      const currentSession = resolveTargetSession(options?.sessionId)
      const hasActiveRun =
        isChatStreamActive(currentSession.id) || isChatSessionBusy(currentSession)

      if (hasActiveRun) {
        throw new AppError('VALIDATION', readMessage(locale, 'chat.rewindWhileActive'))
      }

      const rewindedAt = Date.now()
      const preview = rewindSessionWorkspaceContextBeforeMessage(
        currentSession,
        currentSession.id,
        messageId,
        rewindedAt
      )
      if (!preview) {
        throw new AppError('NOT_FOUND', readMessage(locale, 'chat.rewindMessageNotFound'))
      }

      const rewoundMessage = toNullable(preview.removedMessages[0])
      const survey = surveyRewindRemoval(preview.removedMessages)
      const noticeText = buildRewindNoticeText({
        locale,
        fidelity: resolveRewindFidelity(survey),
        survey,
      })
      const notice = noticeText
        ? createSystemNoticeMessage({ ...noticeText, timestamp: rewindedAt })
        : null

      pendingClientRequestRef.current = null

      let applied = false
      let rewoundSession: Nullable<ChatSession> = null
      updateChatSession(currentSession.id, (session) => {
        const next = rewindSessionWorkspaceContextBeforeMessage(
          session,
          currentSession.id,
          messageId,
          rewindedAt,
          { notice }
        )
        if (!next) return session

        applied = true
        rewoundSession = {
          ...next.session,
          contextView: null,
          contextViewStore: {
            ...next.session.contextViewStore,
            activeViewId: null,
            views: [],
          },
        }
        return rewoundSession
      })

      if (!applied) {
        throw new AppError('NOT_FOUND', readMessage(locale, 'chat.rewindMessageNotFound'))
      }

      // 订阅驱动的普通保存对分页会话只 patch 窗口、总长只增不减，被截断的消息会留在磁盘上并在
      // 重启后复活。回退必须显式声明新的权威总长，这是唯一允许缩短时间线的写盘路径。
      if (rewoundSession) persistRewoundChatSessionToDiskNow(rewoundSession)
      bumpConversationVersion()

      return rewoundMessage
    }
  )

  return { stopStreaming, buildRewindPlanForMessage, rewindToMessage }
}
