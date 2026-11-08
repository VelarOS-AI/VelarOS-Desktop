import type { AppLocale } from '@velaros/ipc/protocol'
import { useMemoizedFn } from 'ahooks'

import { AppError } from '@velaros-ai/velaros/core/error'

import { updateChatSession } from '@/hooks/chat/runtime/models/chatStore'

import { applyExecutionFailureToSession } from '../../../state/session/chatExecutionActions'
import { formatChatErrorMessage } from '../../../state/session/chatSessionMessageState'

interface UseChatExecutionFailureHandlerParams {
  locale: AppLocale
  isSessionStreaming: (sessionId: string) => boolean
  discardSessionStreamState: (sessionId: string) => void
}

export function useChatExecutionFailureHandler({
  locale,
  isSessionStreaming,
  discardSessionStreamState,
}: UseChatExecutionFailureHandlerParams): (sessionId: string, error: unknown) => void {
  return useMemoizedFn((sessionId: string, error: unknown): void => {
    if (!isSessionStreaming(sessionId)) return

    const appError = AppError.from(error, 'IPC')
    const message = formatChatErrorMessage(appError, locale)
    updateChatSession(sessionId, (session) => applyExecutionFailureToSession(session, message))
    discardSessionStreamState(sessionId)
  })
}
