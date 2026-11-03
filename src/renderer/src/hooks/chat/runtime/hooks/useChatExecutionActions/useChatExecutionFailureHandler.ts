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
}: UseChatExecutionFailureHandlerParams): (sessionId: string, error: any) => void {
  return useMemoizedFn((streamScopeId: string, error: any): void => {
    if (!isSessionStreaming(streamScopeId)) return

    const appError = AppError.from(error, 'IPC')
    const message = formatChatErrorMessage(appError, locale)
    // member=session：stream scope key 即成员会话 id。
    const sourceSessionId = streamScopeId

    // member=session：直接对该成员会话写入执行失败。
    updateChatSession(sourceSessionId, (session) =>
      applyExecutionFailureToSession(session, message)
    )
    discardSessionStreamState(streamScopeId)
  })
}
