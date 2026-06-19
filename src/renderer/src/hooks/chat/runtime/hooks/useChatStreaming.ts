import { useChatStreamSnapshotRecovery } from '@hooks/chat/runtime/hooks/useChatStreamSnapshotRecovery'

import type { UseChatStreamingOptions, UseChatStreamingReturn } from './useChatStreaming/types'
import { useChatStreamingDisplayQueue } from './useChatStreaming/useChatStreamingDisplayQueue'
import { useChatStreamingEventApplicators } from './useChatStreaming/useChatStreamingEventApplicators'
import { useChatStreamingLifecycle } from './useChatStreaming/useChatStreamingLifecycle'
import { useChatStreamingListen } from './useChatStreaming/useChatStreamingListen'
import { useChatStreamingSessionRegistry } from './useChatStreaming/useChatStreamingSessionRegistry'
import { useChatStreamingTypingFlush } from './useChatStreaming/useChatStreamingTypingFlush'
import { useChatWorkspaceCheckpointDiffCapture } from './useChatStreaming/useChatWorkspaceCheckpointDiffCapture'

export type { UseChatStreamingOptions, UseChatStreamingReturn } from './useChatStreaming/types'

export function useChatStreaming({
  locale,
  stateRef,
  updateSession,
  runWorkspaceMutationQueued,
  onRuntimeModelFallback,
  onPromptFeaturesEnabled,
}: UseChatStreamingOptions): UseChatStreamingReturn {
  const registry = useChatStreamingSessionRegistry({ stateRef, updateSession })

  const workspaceCheckpointDiff = useChatWorkspaceCheckpointDiffCapture({
    runWorkspaceMutationQueued,
    updateSession,
  })

  const typing = useChatStreamingTypingFlush({
    registry,
    updateSession,
    onRunCompleted: workspaceCheckpointDiff.captureCompletedRunWorkspaceDiff,
  })

  const applicators = useChatStreamingEventApplicators({
    locale,
    updateSession,
    registry,
    typing,
    onRuntimeModelFallback,
    onPromptFeaturesEnabled,
  })

  const displayQueue = useChatStreamingDisplayQueue({
    applicator: applicators.applicator,
    registry,
    typing,
  })

  const lifecycle = useChatStreamingLifecycle({
    stateRef,
    updateSession,
    registry,
    typing,
    displayQueue,
  })

  useChatStreamSnapshotRecovery({
    stateRef,
    applyStreamSnapshot: applicators.applyStreamSnapshot,
  })

  useChatStreamingListen({
    registry,
    typing,
    applicator: applicators.applicator,
    displayQueue,
  })

  const {
    markSessionStreaming,
    isSessionStreaming,
    setPendingClientRequest,
    streamingRef,
    pendingClientRequestRef,
  } = registry

  return {
    streamingRef,
    pendingClientRequestRef,
    prepareSessionStreamStart: lifecycle.prepareSessionStreamStart,
    interruptActiveStream: lifecycle.interruptActiveStream,
    discardSessionStreamState: lifecycle.discardSessionStreamState,
    flushSessionCache: applicators.flushSessionCache,
    markSessionStreaming,
    isSessionStreaming,
    setPendingClientRequest,
    flushAllPendingText: lifecycle.flushAllPendingText,
  }
}
