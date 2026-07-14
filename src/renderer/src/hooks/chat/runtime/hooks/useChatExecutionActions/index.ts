import type {
  UseChatExecutionActionsOptions,
  UseChatExecutionActionsReturn,
} from './types'
import { useChatExecutionFailureHandler } from './useChatExecutionFailureHandler'
import { useChatExecutionResolveConfirmation } from './useChatExecutionResolveConfirmation'
import { useChatExecutionSendMessage } from './useChatExecutionSendMessage'
import { useChatExecutionStopRewind } from './useChatExecutionStopRewind'

export type { UseChatExecutionActionsOptions, UseChatExecutionActionsReturn } from './types'

export function useChatExecutionActions({
  locale,
  pendingClientRequestRef,
  prepareSessionStreamStart,
  interruptActiveStream,
  discardSessionStreamState,
  enqueueDeferredSubmission,
  ensureSessionWorkspacePayloadsHydrated,
  bumpConversationVersion,
  runWorkspaceMutationQueued,
  markSessionStreaming,
  isSessionStreaming,
  setPendingClientRequest,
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
    setPendingClientRequest,
    handleExecutionFailureForSession,
    runWorkspaceMutationQueued,
  })

  const resolveConfirmation = useChatExecutionResolveConfirmation({
    locale,
    prepareSessionStreamStart,
    markSessionStreaming,
    handleExecutionFailureForSession,
  })

  const { stopStreaming, rewindToMessage } = useChatExecutionStopRewind({
    locale,
    pendingClientRequestRef,
    interruptActiveStream,
    bumpConversationVersion,
  })

  return {
    sendMessage,
    resolveConfirmation,
    stopStreaming,
    rewindToMessage,
  }
}
