import { AppError } from '@velaros-ai/core/error'
import type { AppLocale } from '@velaros-ai/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import { updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import {
  readChatStreamSourceSessionIdFromScope,
} from '@hooks/chat/runtime/models/chatStreamingStore'

import { applyExecutionFailureToSession } from '../../../state/session/chatExecutionActions'
import { formatChatErrorMessage } from '../../../state/session/chatSessionState'

interface UseChatExecutionFailureHandlerParams {
  locale: AppLocale
  isSessionStreaming: (sessionId: string) => boolean
  discardSessionStreamState: (sessionId: string) => void
}

export function useChatExecutionFailureHandler({
  locale,
  isSessionStreaming,
  discardSessionStreamState,
}: UseChatExecutionFailureHandlerParams): (sessionId: string, error: any) => void {
  return useMemoizedFn((streamScopeId: string, error: any): void => {
    if (!isSessionStreaming(streamScopeId)) return

    const appError = AppError.from(error, 'IPC')
    const message = formatChatErrorMessage(appError, locale)
    const sourceSessionId = readChatStreamSourceSessionIdFromScope(streamScopeId)

    // member=session：直接对该成员会话写入执行失败。
    updateChatSession(sourceSessionId, (session) =>
      applyExecutionFailureToSession(session, message)
    )
    discardSessionStreamState(streamScopeId)
  })
}
