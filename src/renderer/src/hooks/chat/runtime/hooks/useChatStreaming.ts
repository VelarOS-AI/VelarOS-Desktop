import { useChatStreamSnapshotRecovery } from '@hooks/chat/runtime/hooks/useChatStreamSnapshotRecovery'

import type { UseChatStreamingOptions, UseChatStreamingReturn } from './useChatStreaming/types'
import { useChatStreamingEventApplicators } from './useChatStreaming/useChatStreamingEventApplicators'
import { useChatStreamingLifecycle } from './useChatStreaming/useChatStreamingLifecycle'
import { useChatStreamingListen } from './useChatStreaming/useChatStreamingListen'
import { useChatStreamingSessionRegistry } from './useChatStreaming/useChatStreamingSessionRegistry'
import { useChatStreamingTypingFlush } from './useChatStreaming/useChatStreamingTypingFlush'
import { useChatStreamPacer } from './useChatStreaming/useChatStreamPacer'
import { useChatWorkspaceCheckpointDiffCapture } from './useChatStreaming/useChatWorkspaceCheckpointDiffCapture'

export type { UseChatStreamingOptions, UseChatStreamingReturn } from './useChatStreaming/types'

export function useChatStreaming({
  locale,
  runWorkspaceMutationQueued,
  onRuntimeModelFallback,
  onPromptFeaturesEnabled,
}: UseChatStreamingOptions): UseChatStreamingReturn {
  const registry = useChatStreamingSessionRegistry()

  const workspaceCheckpointDiff = useChatWorkspaceCheckpointDiffCapture({
    runWorkspaceMutationQueued,
  })

  const typing = useChatStreamingTypingFlush({
    registry,
    onRunCompleted: workspaceCheckpointDiff.captureCompletedRunWorkspaceDiff,
  })

  const applicators = useChatStreamingEventApplicators({
    locale,
    registry,
    typing,
    onRuntimeModelFallback,
    onPromptFeaturesEnabled,
  })

  const pacer = useChatStreamPacer({
    applicator: applicators.applicator,
    registry,
    typing,
  })

  const lifecycle = useChatStreamingLifecycle({
    registry,
    typing,
    pacer,
  })

  useChatStreamSnapshotRecovery({
    applyStreamSnapshot: applicators.applyStreamSnapshot,
  })

  useChatStreamingListen({
    registry,
    typing,
    applicator: applicators.applicator,
    pacer,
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
