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
import { useWorkspaceMutationLock } from './workspaceMutationLock'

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

  const workspaceMutationLock = useWorkspaceMutationLock(locale)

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
    runWorkspaceMutationQueued: workspaceMutationLock.runQueued,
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
      withWorkspaceMutationLock: workspaceMutationLock.runExclusive,
    })

  const sessionBranchActions = useChatExecutionBranches({
    locale,
    stateRef,
    streamingRef,
    bumpConversationVersion,
    updateSession,
    withWorkspaceMutationLock: workspaceMutationLock.runExclusive,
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
