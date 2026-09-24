import type { UseChatExecutionActionsOptions, UseChatExecutionActionsReturn } from './types'
import { useChatExecutionFailureHandler } from './useChatExecutionFailureHandler'
import { useChatExecutionResolveConfirmation } from './useChatExecutionResolveConfirmation'
import { useChatExecutionSendMessage } from './useChatExecutionSendMessage'
import { useChatExecutionStopRewind } from './useChatExecutionStopRewind'

export type { UseChatExecutionActionsOptions, UseChatExecutionActionsReturn } from './types'

export function useChatExecutionActions({
  locale,
  prepareSessionStreamStart,
  interruptActiveStream,
  discardSessionStreamState,
  enqueueDeferredSubmission,
  ensureSessionWorkspacePayloadsHydrated,
  bumpConversationVersion,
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

  const { stopStreaming, buildRewindPlanForMessage, rewindToMessage } = useChatExecutionStopRewind({
    locale,
    interruptActiveStream,
    bumpConversationVersion,
  })

  return {
    sendMessage,
    resolveConfirmation,
    stopStreaming,
    buildRewindPlanForMessage,
    rewindToMessage,
  }
}
