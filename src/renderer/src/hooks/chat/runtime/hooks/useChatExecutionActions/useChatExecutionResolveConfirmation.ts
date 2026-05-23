import { useMemoizedFn } from '@hooks/ahooks'
import { resolveChatExecutionConfirmation } from '@hooks/chat/runtime/ipc/chatExecutionIpcEffects'
import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'

import { applyConfirmationResolveToSession } from '../../../state/session/chatExecutionActions'
import { getActiveSession } from '../../../state/session/chatSessionState'

interface UseChatExecutionResolveConfirmationParams {
  stateRef: { current: ChatState }
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  handleExecutionFailureForSession: (sessionId: string, error: unknown) => void
}

interface ResolveConfirmationOptions {
  confirmationCardId?: LooseOptional<string>
}

export function useChatExecutionResolveConfirmation({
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
      updateSession(sessionId, (session) => applyConfirmationResolveToSession(session))
      markSessionStreaming(sessionId, true)

      try {
        await resolveChatExecutionConfirmation({
          sessionId,
          approved,
          rejectionMessage: rejectionMessage?.trim() || null,
          confirmationCardId: options?.confirmationCardId?.trim() || null,
        })
      } catch (error) {
        handleExecutionFailureForSession(sessionId, error)
      }
    }
  )
}
