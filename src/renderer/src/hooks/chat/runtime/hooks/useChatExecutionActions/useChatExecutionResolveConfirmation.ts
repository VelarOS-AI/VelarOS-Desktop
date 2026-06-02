import type { AppLocale, UserActionCardResult } from '@shared/types'
import { useMemoizedFn } from '@hooks/ahooks'
import { resolveChatExecutionConfirmation } from '@hooks/chat/runtime/ipc/chatExecutionIpcEffects'
import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { translateMessage } from '@/i18n'

import { reconcileSessionPendingInteractionWithMain } from '../../ipc/chatSessionPendingInteractionEffects'
import {
  applyConfirmationResolveToSession,
  applyStalePendingInteractionNoticeToSession,
} from '../../../state/session/chatExecutionActions'
import { getActiveSession } from '../../../state/session/chatSessionState'

interface UseChatExecutionResolveConfirmationParams {
  locale: AppLocale
  stateRef: { current: ChatState }
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  handleExecutionFailureForSession: (sessionId: string, error: any) => void
}

interface ResolveConfirmationOptions {
  userActionCardResults?: UserActionCardResult[]
}

export function useChatExecutionResolveConfirmation({
  locale,
  stateRef,
  updateSession,
  markSessionStreaming,
  handleExecutionFailureForSession,
}: UseChatExecutionResolveConfirmationParams): (
  approved: boolean,
  rejectionMessage?: LooseOptional<string>,
  options?: ResolveConfirmationOptions
) => Promise<void> {
  return useMemoizedFn(
    async (
      approved: boolean,
      rejectionMessage?: LooseOptional<string>,
      options?: ResolveConfirmationOptions
    ): Promise<void> => {
      const currentSession = getActiveSession(stateRef.current)

      if (currentSession.runtime.status !== 'awaiting-confirmation') {
        return
      }

      const sessionId = currentSession.id
      const reconciled = await reconcileSessionPendingInteractionWithMain(currentSession)
      if (reconciled.runtime.status !== 'awaiting-confirmation') {
        const notice = translateMessage(locale, 'chat.stalePendingInteraction')
        updateSession(sessionId, (session) =>
          applyStalePendingInteractionNoticeToSession(session, notice)
        )
        return
      }

      updateSession(sessionId, (session) => applyConfirmationResolveToSession(session))
      markSessionStreaming(sessionId, true)

      try {
        await resolveChatExecutionConfirmation({
          sessionId,
          approved,
          rejectionMessage: rejectionMessage?.trim() || null,
          userActionCardResults: toNullable(options?.userActionCardResults),
        })
      } catch (error) {
        handleExecutionFailureForSession(sessionId, error)
      }
    }
  )
}
