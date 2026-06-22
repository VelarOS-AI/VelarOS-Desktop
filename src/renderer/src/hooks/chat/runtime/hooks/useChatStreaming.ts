import { useChatStreamSnapshotRecovery } from '@hooks/chat/runtime/hooks/useChatStreamSnapshotRecovery'
import { readChatStreamSourceSessionIdFromScope } from '@hooks/chat/runtime/models/chatStreamingStore'
import { updateSessionWorkspaceContextProjection } from '@hooks/chat/state/session/chatSessionState'
import { useMemoizedFn } from '@hooks/generic'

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
  stateRef,
  updateSession,
  runWorkspaceMutationQueued,
  onRuntimeModelFallback,
  onPromptFeaturesEnabled,
}: UseChatStreamingOptions): UseChatStreamingReturn {
  const registry = useChatStreamingSessionRegistry({ stateRef, updateSession })
  const updateStreamSession = useMemoizedFn(
    (streamScopeId: string, updater: Parameters<typeof updateSession>[1]): void => {
      const sourceSessionId = readChatStreamSourceSessionIdFromScope(streamScopeId)
      const workspaceContextId = registry.getSessionStreamWorkspaceContextId(streamScopeId)
      if (!workspaceContextId) return

      updateSession(sourceSessionId, (session) =>
        updateSessionWorkspaceContextProjection(session, workspaceContextId, updater)
      )
    }
  )

  const workspaceCheckpointDiff = useChatWorkspaceCheckpointDiffCapture({
    runWorkspaceMutationQueued,
    updateSession,
  })

  const typing = useChatStreamingTypingFlush({
    registry,
    updateSession: updateStreamSession,
    onRunCompleted: workspaceCheckpointDiff.captureCompletedRunWorkspaceDiff,
  })

  const applicators = useChatStreamingEventApplicators({
    locale,
    updateSession: updateStreamSession,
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
    stateRef,
    updateSession: updateStreamSession,
    registry,
    typing,
    pacer,
  })

  useChatStreamSnapshotRecovery({
    stateRef,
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
