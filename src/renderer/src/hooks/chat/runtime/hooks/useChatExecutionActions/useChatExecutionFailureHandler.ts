import { AppError } from '@velaros/core/error'
import type { AppLocale } from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import {
  chatStreamingStore,
  readChatStreamSourceSessionIdFromScope,
} from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { updateSessionWorkspaceContextProjection } from '@hooks/chat/state/session/chatSessionState'

import { applyExecutionFailureToSession } from '../../../state/session/chatExecutionActions'
import { formatChatErrorMessage } from '../../../state/session/chatSessionState'

interface UseChatExecutionFailureHandlerParams {
  locale: AppLocale
  isSessionStreaming: (sessionId: string) => boolean
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  discardSessionStreamState: (sessionId: string) => void
}

export function useChatExecutionFailureHandler({
  locale,
  isSessionStreaming,
  updateSession,
  discardSessionStreamState,
}: UseChatExecutionFailureHandlerParams): (sessionId: string, error: any) => void {
  return useMemoizedFn((streamScopeId: string, error: any): void => {
    if (!isSessionStreaming(streamScopeId)) return

    const appError = AppError.from(error, 'IPC')
    const message = formatChatErrorMessage(appError, locale)
    const sourceSessionId = readChatStreamSourceSessionIdFromScope(streamScopeId)
    const workspaceContextId = toNullable(
      chatStreamingStore.streamWorkspaceContextIds.get(streamScopeId)?.trim() || null
    )
    if (!workspaceContextId) {
      discardSessionStreamState(streamScopeId)
      return
    }

    updateSession(sourceSessionId, (session) =>
      updateSessionWorkspaceContextProjection(session, workspaceContextId, (contextSession) =>
        applyExecutionFailureToSession(contextSession, message)
      )
    )
    discardSessionStreamState(streamScopeId)
  })
}
