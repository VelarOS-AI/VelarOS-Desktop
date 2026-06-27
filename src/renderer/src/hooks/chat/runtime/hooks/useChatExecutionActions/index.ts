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
  stateRef,
  pendingClientRequestRef,
  prepareSessionStreamStart,
  interruptActiveStream,
  discardSessionStreamState,
  enqueueDeferredSubmission,
  ensureSessionWorkspacePayloadsHydrated,
  updateSession,
  bumpConversationVersion,
  runWorkspaceMutationQueued,
  markSessionStreaming,
  isSessionStreaming,
  setPendingClientRequest,
}: UseChatExecutionActionsOptions): UseChatExecutionActionsReturn {
  const handleExecutionFailureForSession = useChatExecutionFailureHandler({
    locale,
    isSessionStreaming,
    updateSession,
    discardSessionStreamState,
  })

  const sendMessage = useChatExecutionSendMessage({
    locale,
    stateRef,
    prepareSessionStreamStart,
    discardSessionStreamState,
    enqueueDeferredSubmission,
    ensureSessionWorkspacePayloadsHydrated,
    updateSession,
    markSessionStreaming,
    setPendingClientRequest,
    handleExecutionFailureForSession,
    runWorkspaceMutationQueued,
  })

  const resolveConfirmation = useChatExecutionResolveConfirmation({
    locale,
    stateRef,
    updateSession,
    prepareSessionStreamStart,
    markSessionStreaming,
    handleExecutionFailureForSession,
  })

  const { stopStreaming, rewindToMessage } = useChatExecutionStopRewind({
    locale,
    stateRef,
    pendingClientRequestRef,
    interruptActiveStream,
    bumpConversationVersion,
    updateSession,
  })

  return {
    sendMessage,
    resolveConfirmation,
    stopStreaming,
    rewindToMessage,
  }
}
