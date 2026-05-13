import type {
  UseChatExecutionActionsOptions,
  UseChatExecutionActionsReturn,
} from './types'
import { useChatExecutionFailureHandler } from './useChatExecutionFailureHandler'
import { useChatExecutionResolveConfirmation } from './useChatExecutionResolveConfirmation'
import { useChatExecutionSendMessage } from './useChatExecutionSendMessage'
import { useChatExecutionSessionReset } from './useChatExecutionSessionReset'
import { useChatExecutionStopClearRewind } from './useChatExecutionStopClearRewind'

export type { UseChatExecutionActionsOptions, UseChatExecutionActionsReturn } from './types'

export function useChatExecutionActions({
  locale,
  stateRef,
  streamingRef,
  pendingClientRequestRef,
  prepareSessionStreamStart,
  interruptActiveStream,
  discardSessionStreamState,
  enqueueDeferredSubmission,
  ensureSessionWorkspacePayloadsHydrated,
  updateCurrentSession,
  updateSession,
  bumpConversationVersion,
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

  const resetActiveSession = useChatExecutionSessionReset({
    locale,
    streamingRef,
    pendingClientRequestRef,
    interruptActiveStream,
    updateCurrentSession,
    bumpConversationVersion,
  })

  const sendMessage = useChatExecutionSendMessage({
    locale,
    stateRef,
    streamingRef,
    prepareSessionStreamStart,
    discardSessionStreamState,
    enqueueDeferredSubmission,
    ensureSessionWorkspacePayloadsHydrated,
    updateSession,
    markSessionStreaming,
    setPendingClientRequest,
    handleExecutionFailureForSession,
  })

  const resolveConfirmation = useChatExecutionResolveConfirmation({
    stateRef,
    updateSession,
    markSessionStreaming,
    handleExecutionFailureForSession,
  })

  const { stopStreaming, clearMessages, rewindToMessage } = useChatExecutionStopClearRewind({
    locale,
    stateRef,
    streamingRef,
    pendingClientRequestRef,
    interruptActiveStream,
    resetActiveSession,
    bumpConversationVersion,
    updateSession,
  })

  return {
    sendMessage,
    resolveConfirmation,
    stopStreaming,
    clearMessages,
    rewindToMessage,
  }
}
