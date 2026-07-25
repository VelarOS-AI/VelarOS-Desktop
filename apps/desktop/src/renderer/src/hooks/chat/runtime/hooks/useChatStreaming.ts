import { Log } from '@velaros-ai/core'
import { Result } from '@velaros-ai/core/result'

import { useChatStreamSnapshotRecovery } from '@hooks/chat/runtime/hooks/useChatStreamSnapshotRecovery'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { rendererIpc } from '@/ipc'

import type { UseChatStreamingOptions, UseChatStreamingReturn } from './useChatStreaming/types'
import { useChatStreamingEventApplicators } from './useChatStreaming/useChatStreamingEventApplicators'
import { useChatStreamingLifecycle } from './useChatStreaming/useChatStreamingLifecycle'
import { useChatStreamingListen } from './useChatStreaming/useChatStreamingListen'
import { useChatStreamingSessionRegistry } from './useChatStreaming/useChatStreamingSessionRegistry'
import { useChatStreamingTypingFlush } from './useChatStreaming/useChatStreamingTypingFlush'
import { useChatStreamPacer } from './useChatStreaming/useChatStreamPacer'
import { useChatWorkspaceCheckpointDiffCapture } from './useChatStreaming/useChatWorkspaceCheckpointDiffCapture'

export type { UseChatStreamingOptions, UseChatStreamingReturn } from './useChatStreaming/types'

const log = Log.tag('chat-codegraph-sync')

function requestCodeGraphSyncForCompletedRun(completedSession: ChatSession): void {
  const projectRoot = completedSession.rootPath?.trim()
  if (!projectRoot) return

  void rendererIpc.workspace
    .syncProjectCodeGraph({
      sessionId: completedSession.id,
      projectRoot,
    })
    .then((result) => {
      Result.match(result, {
        ok: () => undefined,
        fail: (error) => {
          log.debug('completed chat run CodeGraph sync request failed', {
            projectRoot,
            error,
          })
        },
      })
    })
    .catch((error) => {
      log.debug('completed chat run CodeGraph sync request rejected', {
        projectRoot,
        error: String(error),
      })
    })
}

export function useChatStreaming({
  locale,
  runWorkspaceMutationQueued,
  onRuntimeModelFallback,
  onPromptFeaturesEnabled,
  onPromptFeaturesDisabled,
}: UseChatStreamingOptions): UseChatStreamingReturn {
  const registry = useChatStreamingSessionRegistry()

  const workspaceCheckpointDiff = useChatWorkspaceCheckpointDiffCapture({
    runWorkspaceMutationQueued,
  })

  const typing = useChatStreamingTypingFlush({
    registry,
    onRunCompleted: (streamScopeId, completedSession) => {
      workspaceCheckpointDiff.captureCompletedRunWorkspaceDiff(streamScopeId, completedSession)
      requestCodeGraphSyncForCompletedRun(completedSession)
    },
  })

  const applicators = useChatStreamingEventApplicators({
    locale,
    registry,
    typing,
    onRuntimeModelFallback,
    onPromptFeaturesEnabled,
    onPromptFeaturesDisabled,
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
    pacer,
    replayPendingLog: applicators.flushSessionCache,
    onPromptFeaturesEnabled,
    onPromptFeaturesDisabled,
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
