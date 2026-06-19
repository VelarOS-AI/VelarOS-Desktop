import type {
  UseChatExecutionActionsOptions,
  UseChatExecutionActionsReturn,
} from './types'
import { useChatExecutionBranches } from './useChatExecutionBranches'
import { useChatExecutionCheckpointTravel } from './useChatExecutionCheckpointTravel'
import { useChatExecutionFailureHandler } from './useChatExecutionFailureHandler'
import { useChatExecutionResolveConfirmation } from './useChatExecutionResolveConfirmation'
import { useChatExecutionSendMessage } from './useChatExecutionSendMessage'
import { useChatExecutionStopRewind } from './useChatExecutionStopRewind'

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
  updateSession,
  bumpConversationVersion,
  runWorkspaceMutationQueued,
  withWorkspaceMutationLock,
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
    streamingRef,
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
    markSessionStreaming,
    handleExecutionFailureForSession,
  })

  const { stopStreaming, rewindToMessage } = useChatExecutionStopRewind({
    locale,
    stateRef,
    streamingRef,
    pendingClientRequestRef,
    interruptActiveStream,
    bumpConversationVersion,
    updateSession,
  })

  const { travelToCheckpoint, travelStepBack, travelStepForward, travelToHead } =
    useChatExecutionCheckpointTravel({
      locale,
      stateRef,
      streamingRef,
      bumpConversationVersion,
      updateSession,
      withWorkspaceMutationLock,
    })

  const sessionBranchActions = useChatExecutionBranches({
    locale,
    stateRef,
    streamingRef,
    bumpConversationVersion,
    updateSession,
    withWorkspaceMutationLock,
  })

  return {
    sendMessage,
    resolveConfirmation,
    stopStreaming,
    rewindToMessage,
    travelToCheckpoint,
    travelStepBack,
    travelStepForward,
    travelToHead,
    sessionBranchActions,
  }
}
