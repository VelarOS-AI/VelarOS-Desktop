import type { UseChatExecutionActionsOptions, UseChatExecutionActionsReturn } from './types'
import { useChatExecutionFailureHandler } from './useChatExecutionFailureHandler'
import { useChatExecutionResolveConfirmation } from './useChatExecutionResolveConfirmation'
import { useChatExecutionSendMessage } from './useChatExecutionSendMessage'
import { useChatExecutionStopRevert } from './useChatExecutionStopRevert'

export type { UseChatExecutionActionsOptions, UseChatExecutionActionsReturn } from './types'

export function useChatExecutionActions({
  locale,
  prepareSessionStreamStart,
  interruptActiveStream,
  discardSessionStreamState,
  enqueueDeferredSubmission,
  ensureSessionWorkspacePayloadsHydrated,
  markSessionStreaming,
  isSessionStreaming,
}: UseChatExecutionActionsOptions): UseChatExecutionActionsReturn {
  const handleExecutionFailureForSession = useChatExecutionFailureHandler({
    locale,
    isSessionStreaming,
    discardSessionStreamState,
  })

  const sendMessage = useChatExecutionSendMessage({
    locale,
    prepareSessionStreamStart,
    discardSessionStreamState,
    enqueueDeferredSubmission,
    ensureSessionWorkspacePayloadsHydrated,
    markSessionStreaming,
    handleExecutionFailureForSession,
  })

  const resolveConfirmation = useChatExecutionResolveConfirmation({
    locale,
    prepareSessionStreamStart,
    markSessionStreaming,
    handleExecutionFailureForSession,
  })

  const { stopStreaming, buildRevertPlanForMessage, prepareRevert } = useChatExecutionStopRevert({
    locale,
    interruptActiveStream,
  })

  return {
    sendMessage,
    resolveConfirmation,
    stopStreaming,
    buildRevertPlanForMessage,
    prepareRevert,
  }
}
