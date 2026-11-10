import { useRef } from 'react'
import type { InteractionAnswer } from '@velaros/ipc/protocol'
import { useLatest, useMemoizedFn } from 'ahooks'

import { answerChatInteraction } from '@/hooks/chat/runtime/ipc/chatExecutionIpcEffects'
import { getChatState, updateChatSession } from '@/hooks/chat/runtime/models/chatStore'
import type { ChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'

import { applyInteractionAnswerToSession } from '../../../state/session/chatExecutionActions'
import { reconcileSessionPendingInteractionWithMain } from '../../ipc/chatSessionPendingInteractionEffects'

interface UseChatInteractionAnswerParams {
  prepareSessionStreamStart: (sessionId: string) => void
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  handleExecutionFailureForSession: (sessionId: string, error: unknown) => void
}

/** 这张卡还在等回答：消息里有它，而且没答过。 */
function findPendingInteraction(session: ChatSession, requestId: string): boolean {
  return session.messages.some((message) =>
    message.blocks.some(
      (block) =>
        block.type === 'interaction' && block.id === requestId && block.status === 'pending'
    )
  )
}

/** 会话此刻停在等这张卡：确认一类按请求身份认，一句话的提问只会有一个在等。 */
function isAwaitingInteraction(session: ChatSession, requestId: string): boolean {
  const runtime = session.runtime
  if (runtime.status === 'awaiting-confirmation')
    return runtime.awaitingConfirmationId === requestId
  return runtime.status === 'awaiting-input'
}

/**
 * 交互卡上的回答：按请求身份交回主进程，主进程转成 Platform 认的值并把回答写上卡。会话停在等这张卡时先
 * 切回运行态再交，接着跑的流不会被当成迟到的输入丢掉；交失败时和主进程对账——卡还在等就回到等待态，
 * 已经不在了按失败收尾。同一张卡正在交的时候再点不会重复交。
 */
export function useChatInteractionAnswer({
  prepareSessionStreamStart,
  markSessionStreaming,
  handleExecutionFailureForSession,
}: UseChatInteractionAnswerParams): (
  sessionId: string,
  requestId: string,
  answer: InteractionAnswer
) => Promise<void> {
  const pendingReplies = useRef(new Set<string>())
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const localeLatest = useLatest(locale)
  return useMemoizedFn(async (sessionId, requestId, answer): Promise<void> => {
    const session = getChatState().sessions.find((item) => item.id === sessionId)
    if (!session || !findPendingInteraction(session, requestId)) return
    const replyKey = `${sessionId}:${requestId}`
    if (pendingReplies.current.has(replyKey)) return
    pendingReplies.current.add(replyKey)
    try {
      if (isAwaitingInteraction(session, requestId)) {
        updateChatSession(sessionId, applyInteractionAnswerToSession)
        prepareSessionStreamStart(sessionId)
        markSessionStreaming(sessionId, true)
      }
      await answerChatInteraction({ sessionId, requestId, answer })
    } catch (error) {
      const latest = getChatState().sessions.find((item) => item.id === sessionId) ?? session
      let reconciliationFailed = false
      const reconciled = await reconcileSessionPendingInteractionWithMain(latest, (queryError) => {
        reconciliationFailed = true
        messageLatest.current.error({
          title: tLatest.current('workspace.chatLoadFailed'),
          description: translateAppErrorMessage(localeLatest.current, queryError),
        })
      })
      const current = getChatState().sessions.find((item) => item.id === sessionId)
      if (current?.runtime !== latest.runtime || !findPendingInteraction(current, requestId)) return
      if (reconciliationFailed) {
        if (isAwaitingInteraction(session, requestId)) {
          updateChatSession(sessionId, (current) => ({
            ...current,
            runtime: session.runtime,
            isStreaming: false,
          }))
          markSessionStreaming(sessionId, false)
        }
        return
      }
      if (
        reconciled.runtime.status === 'awaiting-confirmation' ||
        reconciled.runtime.status === 'awaiting-input'
      ) {
        updateChatSession(sessionId, (current) => ({
          ...current,
          runtime: reconciled.runtime,
          isStreaming: false,
        }))
        markSessionStreaming(sessionId, false)
      } else handleExecutionFailureForSession(sessionId, error)
    } finally {
      pendingReplies.current.delete(replyKey)
    }
  })
}
