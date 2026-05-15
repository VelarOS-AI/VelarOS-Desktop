import { AppError } from '@shared/error'
import type { AppLocale } from '@shared/types'
import { useMemoizedFn } from '@hooks/ahooks'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'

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
}: UseChatExecutionFailureHandlerParams): (sessionId: string, error: unknown) => void {
  return useMemoizedFn((sessionId: string, error: unknown): void => {
    if (!isSessionStreaming(sessionId)) {
      return
    }

    const appError = AppError.from(error, 'IPC')
    const message = formatChatErrorMessage(appError, locale)

    updateSession(sessionId, (session) => applyExecutionFailureToSession(session, message))
    discardSessionStreamState(sessionId)
  })
}
