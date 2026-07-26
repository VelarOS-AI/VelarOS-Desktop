import { toNullable } from '@velaros-ai/core'
import type { AppLocale, UserActionCardResult } from '@velaros-ai/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import type { PrepareSessionStreamStartOptions } from '@hooks/chat/runtime/hooks/useChatStreaming/types'
import { resolveChatExecutionConfirmation } from '@hooks/chat/runtime/ipc/chatExecutionIpcEffects'
import { getChatState, updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import { getChatStreamScopeId } from '@hooks/chat/runtime/models/chatStreamingStore'
import { translateMessage } from '@/i18n'
import { hasDesktopHtmlArtifactPromptFeature } from '@/runtime/conversation/desktopPromptFeaturePolicy'

import {
  applyConfirmationResolveToSession,
  applyStalePendingInteractionNoticeToSession,
} from '../../../state/session/chatExecutionActions'
import {
  getActiveSession,
  updateSessionWorkspaceContext,
} from '../../../state/session/chatSessionState'
import { reconcileSessionPendingInteractionWithMain } from '../../ipc/chatSessionPendingInteractionEffects'

interface UseChatExecutionResolveConfirmationParams {
  locale: AppLocale
  prepareSessionStreamStart: (
    sessionId: string,
    options?: PrepareSessionStreamStartOptions
  ) => void
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  handleExecutionFailureForSession: (sessionId: string, error: any) => void
}

interface ResolveConfirmationOptions {
  sessionId?: LooseOptional<string>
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
  return useMemoizedFn(
    async (
      approved: boolean,
      rejectionMessage?: LooseOptional<string>,
      options?: ResolveConfirmationOptions
    ): Promise<void> => {
      const targetSessionId = toNullable(options?.sessionId?.trim())
      const currentSession =
        (targetSessionId
          ? getChatState().sessions.find((session) => session.id === targetSessionId)
          : null) ?? getActiveSession(getChatState())

      if (currentSession.runtime.status !== 'awaiting-confirmation') return

      const sessionId = currentSession.id
      const reconciled = await reconcileSessionPendingInteractionWithMain(currentSession)
      if (reconciled.runtime.status !== 'awaiting-confirmation') {
        const notice = translateMessage(locale, 'chat.stalePendingInteraction')
        updateChatSession(sessionId, (session) =>
          updateSessionWorkspaceContext(session, (contextSession) =>
            applyStalePendingInteractionNoticeToSession(contextSession, notice)
          )
        )
        return
      }

      updateChatSession(sessionId, (session) =>
        updateSessionWorkspaceContext(session, (contextSession) =>
          applyConfirmationResolveToSession(contextSession)
        )
      )
      const streamScopeId = getChatStreamScopeId(sessionId)
      const sessionFeatures = getChatState().sessions.find(
        (session) => session.id === sessionId
      )?.promptFeatures
      prepareSessionStreamStart(sessionId, {
        // 批准恢复流同样按会话 feature 决定协议解析(曾写死 false 致协议全局失效)。
        htmlArtifactProtocolEnabled: hasDesktopHtmlArtifactPromptFeature(sessionFeatures),
      })
      markSessionStreaming(streamScopeId, true)

      try {
        await resolveChatExecutionConfirmation({
          sessionId,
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
