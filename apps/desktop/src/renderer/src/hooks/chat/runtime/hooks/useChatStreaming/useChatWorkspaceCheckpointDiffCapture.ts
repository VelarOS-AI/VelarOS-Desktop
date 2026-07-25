import { isEmpty,Log } from '@velaros-ai/core'

import { useMemoizedFn } from '@hooks/ahooks'
import {
  captureWorkspaceCheckpoint,
  deleteWorkspaceCheckpoints,
  diffWorkspaceCheckpoint,
} from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import type { WithWorkspaceMutationLock } from '@hooks/chat/runtime/hooks/workspaceMutationLock'
import { updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import { readChatStreamSourceSessionIdFromScope } from '@hooks/chat/runtime/models/chatStreamingStore'
import type {
  ChatMessageWorkspaceCheckpointDiff,
  ChatSession,
} from '@hooks/chat/runtime/models/chatTypes'

import {
  genId,
} from '../../../state/session/chatSessionState'
import {
  applyWorkspaceCheckpointDiffToRunMarker,
  resolveWorkspaceCheckpointDiffTarget,
} from '../../../state/session/chatWorkspaceCheckpointDiff.pure'

const log = Log.tag('chat-workspace-checkpoint-diff')

interface UseChatWorkspaceCheckpointDiffCaptureOptions {
  runWorkspaceMutationQueued: WithWorkspaceMutationLock
}

function applyDiffState(
  sessionId: string,
  messageId: string,
  diff: ChatMessageWorkspaceCheckpointDiff
): void {
  updateChatSession(sessionId, (session) =>
    applyWorkspaceCheckpointDiffToRunMarker(session, messageId, diff)
  )
}

export function useChatWorkspaceCheckpointDiffCapture({
  runWorkspaceMutationQueued,
}: UseChatWorkspaceCheckpointDiffCaptureOptions): {
  captureCompletedRunWorkspaceDiff: (streamScopeId: string, completedSession: ChatSession) => void
} {
  const captureCompletedRunWorkspaceDiff = useMemoizedFn(
    (streamScopeId: string, completedSession: ChatSession): void => {
      const target = resolveWorkspaceCheckpointDiffTarget(completedSession)
      if (!target) return
      const sourceSessionId = readChatStreamSourceSessionIdFromScope(streamScopeId)

      if (isEmpty(target.before.roots)) {
        applyDiffState(sourceSessionId, target.messageId, {
          capturedAt: Date.now(),
          changes: [],
          failedRoots: [],
          error: null,
        })
        return
      }

      void runWorkspaceMutationQueued(async () => {
        const checkpointId = genId()
        let deleteSnapshot: Nullable<Awaited<ReturnType<typeof captureWorkspaceCheckpoint>>> = null

        try {
          const after = await captureWorkspaceCheckpoint({
            sessionId: sourceSessionId,
            checkpointId,
            label: 'Run workspace diff',
            rootPath: completedSession.rootPath,
          })
          deleteSnapshot = after

          if (isEmpty(after.snapshot.roots)) {
            applyDiffState(sourceSessionId, target.messageId, {
              capturedAt: Date.now(),
              changes: [],
              failedRoots: [],
              error: 'workspace checkpoint capture unavailable',
            })
            return
          }

          const diff = await diffWorkspaceCheckpoint({
            sessionId: sourceSessionId,
            before: target.before,
            after: after.snapshot,
          })
          applyDiffState(sourceSessionId, target.messageId, {
            capturedAt: Date.now(),
            changes: diff.changes,
            failedRoots: diff.failedRoots,
            error: null,
          })
        } catch (error) {
          log.warn('capture completed run workspace diff failed', {
            sessionId: sourceSessionId,
            messageId: target.messageId,
            error: String(error),
          })
          applyDiffState(sourceSessionId, target.messageId, {
            capturedAt: Date.now(),
            changes: [],
            failedRoots: [],
            error: String(error),
          })
        } finally {
          if (deleteSnapshot && !isEmpty(deleteSnapshot.snapshot.roots)) {
            await deleteWorkspaceCheckpoints(sourceSessionId, [
              { checkpointId: deleteSnapshot.checkpointId, snapshot: deleteSnapshot.snapshot },
            ])
          }
        }
      })
    }
  )

  return {
    captureCompletedRunWorkspaceDiff,
  }
}
