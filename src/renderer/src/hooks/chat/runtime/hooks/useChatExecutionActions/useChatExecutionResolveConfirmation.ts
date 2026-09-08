import { useRef } from 'react'

import type { AppLocale, UserActionCardResult } from '@velaros-ai/agent/protocol'
import { toNullable } from '@velaros-ai/core'

import { useMemoizedFn } from '@hooks/ahooks'
import type { PrepareSessionStreamStartOptions } from '@hooks/chat/runtime/hooks/useChatStreaming/types'
import { resolveChatExecutionConfirmation } from '@hooks/chat/runtime/ipc/chatExecutionIpcEffects'
import { getChatState, updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import { isPendingConfirmationCurrent } from '@utils/chat/chatSessionPendingInteraction.utils'
import { translateMessage } from '@/i18n'
import { hasDesktopHtmlArtifactPromptFeature } from '@/runtime/conversation/desktopPromptFeaturePolicy'

import {
  applyConfirmationResolveToSession,
  applyStalePendingInteractionNoticeToSession,
} from '../../../state/session/chatExecutionActions'
import { getActiveSession } from '../../../state/session/chatSessionState'
import { reconcileSessionPendingInteractionWithMain } from '../../ipc/chatSessionPendingInteractionEffects'

interface UseChatExecutionResolveConfirmationParams {
  locale: AppLocale
  prepareSessionStreamStart: (sessionId: string, options?: PrepareSessionStreamStartOptions) => void
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  handleExecutionFailureForSession: (sessionId: string, error: any) => void
}

interface ResolveConfirmationOptions {
  sessionId?: LooseOptional<string>
  confirmationId?: string
  userActionCardResults?: UserActionCardResult[]
}

export function useChatExecutionResolveConfirmation({
  locale,
  prepareSessionStreamStart,
  markSessionStreaming,
  handleExecutionFailureForSession,
}: UseChatExecutionResolveConfirmationParams): (
  approved: boolean,
  rejectionMessage?: LooseOptional<string>,
  options?: ResolveConfirmationOptions
) => Promise<void> {
  const pendingReplies = useRef(new Set<string>())
  return useMemoizedFn(
    async (
      approved: boolean,
      rejectionMessage?: LooseOptional<string>,
      options?: ResolveConfirmationOptions
    ): Promise<void> => {
      const targetSessionId = toNullable(options?.sessionId?.trim())
      const currentSession = targetSessionId
        ? getChatState().sessions.find((session) => session.id === targetSessionId)
        : getActiveSession(getChatState())
      if (!currentSession || currentSession.runtime.status !== 'awaiting-confirmation') return
      const confirmationId = options?.confirmationId
      if (confirmationId && !isPendingConfirmationCurrent(currentSession, confirmationId)) return
      const sessionId = currentSession.id
      const replyKey = `${sessionId}:${confirmationId ?? 'legacy'}`
      if (pendingReplies.current.has(replyKey)) return
      pendingReplies.current.add(replyKey)
      try {
        const reconciled = await reconcileSessionPendingInteractionWithMain(currentSession)
        const latest = getChatState().sessions.find((session) => session.id === sessionId)
        if (
          !latest ||
          latest.runtime.awaitingConfirmationId !== currentSession.runtime.awaitingConfirmationId
        )
          return
        if (!confirmationId || !isPendingConfirmationCurrent(reconciled, confirmationId)) {
          // 旧持久化卡只刷新当前请求，用户再次点击新卡时才提交确认。
          updateChatSession(sessionId, (session) => {
            if (
              session.runtime.awaitingConfirmationId !==
              currentSession.runtime.awaitingConfirmationId
            )
              return session
            if (reconciled.runtime.status === 'awaiting-confirmation')
              return { ...session, runtime: reconciled.runtime }
            return applyStalePendingInteractionNoticeToSession(
              session,
              translateMessage(locale, 'chat.stalePendingInteraction')
            )
          })
          return
        }
        if (!isPendingConfirmationCurrent(latest, confirmationId)) return
        updateChatSession(sessionId, applyConfirmationResolveToSession)
        prepareSessionStreamStart(sessionId, {
          htmlArtifactProtocolEnabled: hasDesktopHtmlArtifactPromptFeature(latest.promptFeatures),
        })
        markSessionStreaming(sessionId, true)
        await resolveChatExecutionConfirmation({
          sessionId,
          confirmationId,
          approved,
          rejectionMessage: rejectionMessage?.trim() || null,
          userActionCardResults: toNullable(options?.userActionCardResults),
        })
      } catch (error) {
        const latest = getChatState().sessions.find((session) => session.id === sessionId)
        // 新卡已到达时，旧回复失败不能再把当前等待态改成失败。
        if (
          latest?.runtime.awaitingConfirmationId &&
          latest.runtime.awaitingConfirmationId !== confirmationId
        )
          return
        const reconciled = await reconcileSessionPendingInteractionWithMain(currentSession)
        if (reconciled.runtime.status === 'awaiting-confirmation') {
          updateChatSession(sessionId, (session) =>
            session.runtime.awaitingConfirmationId &&
            session.runtime.awaitingConfirmationId !== confirmationId
              ? session
              : { ...session, runtime: reconciled.runtime }
          )
          return
        }
        handleExecutionFailureForSession(sessionId, error)
      } finally {
        pendingReplies.current.delete(replyKey)
      }
    }
  )
}
