import type { AppLocale, UserActionCardResult } from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import type { PrepareSessionStreamStartOptions } from '@hooks/chat/runtime/hooks/useChatStreaming/types'
import { resolveChatExecutionConfirmation } from '@hooks/chat/runtime/ipc/chatExecutionIpcEffects'
import { getChatStreamScopeId } from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { translateMessage } from '@/i18n'

import {
  applyConfirmationResolveToSession,
  applyStalePendingInteractionNoticeToSession,
} from '../../../state/session/chatExecutionActions'
import {
  getActiveSession,
  updateSessionWorkspaceContextProjection,
} from '../../../state/session/chatSessionState'
import { reconcileSessionPendingInteractionWithMain } from '../../ipc/chatSessionPendingInteractionEffects'

interface UseChatExecutionResolveConfirmationParams {
  locale: AppLocale
  stateRef: { current: ChatState }
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  prepareSessionStreamStart: (
    sessionId: string,
    options?: PrepareSessionStreamStartOptions
  ) => void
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
  prepareSessionStreamStart,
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

      if (currentSession.runtime.status !== 'awaiting-confirmation') return

      const sessionId = currentSession.id
      const workspaceContextId = currentSession.activeWorkspaceContextId
      const reconciled = await reconcileSessionPendingInteractionWithMain(currentSession)
      if (reconciled.runtime.status !== 'awaiting-confirmation') {
        const notice = translateMessage(locale, 'chat.stalePendingInteraction')
        updateSession(sessionId, (session) =>
          updateSessionWorkspaceContextProjection(session, workspaceContextId, (contextSession) =>
            applyStalePendingInteractionNoticeToSession(contextSession, notice)
          )
        )
        return
      }

      updateSession(sessionId, (session) =>
        updateSessionWorkspaceContextProjection(session, workspaceContextId, (contextSession) =>
          applyConfirmationResolveToSession(contextSession)
        )
      )
      const streamScopeId = getChatStreamScopeId(
        sessionId,
        workspaceContextId
      )
      prepareSessionStreamStart(sessionId, {
        htmlArtifactProtocolEnabled: false,
        workspaceContextId,
      })
      markSessionStreaming(streamScopeId, true)

      try {
        await resolveChatExecutionConfirmation({
          sessionId,
          workspaceContextId,
          approved,
          rejectionMessage: rejectionMessage?.trim() || null,
          userActionCardResults: toNullable(options?.userActionCardResults),
        })
      } catch (error) {
        handleExecutionFailureForSession(streamScopeId, error)
      }
    }
  )
}
