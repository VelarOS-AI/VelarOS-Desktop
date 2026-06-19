import { useMemoizedFn } from '@hooks/ahooks'
import {
  captureWorkspaceCheckpoint,
  deleteWorkspaceCheckpoints,
  diffWorkspaceCheckpoint,
} from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import type { WithWorkspaceMutationLock } from '@hooks/chat/runtime/hooks/workspaceMutationLock'
import type {
  ChatMessageWorkspaceCheckpointDiff,
  ChatSession,
} from '@hooks/chat/runtime/models/chatTypes'

import { genId } from '../../../state/session/chatSessionState'
import {
  applyWorkspaceCheckpointDiffToRunMarker,
  resolveWorkspaceCheckpointDiffTarget,
} from '../../../state/session/chatWorkspaceCheckpointDiff.pure'

const log = Log.tag('chat-workspace-checkpoint-diff')

interface UseChatWorkspaceCheckpointDiffCaptureOptions {
  runWorkspaceMutationQueued: WithWorkspaceMutationLock
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}

function applyDiffState(
  updateSession: UseChatWorkspaceCheckpointDiffCaptureOptions['updateSession'],
  sessionId: string,
  messageId: string,
  diff: ChatMessageWorkspaceCheckpointDiff
): void {
  updateSession(sessionId, (session) =>
    applyWorkspaceCheckpointDiffToRunMarker(session, messageId, diff)
  )
}

export function useChatWorkspaceCheckpointDiffCapture({
  runWorkspaceMutationQueued,
  updateSession,
}: UseChatWorkspaceCheckpointDiffCaptureOptions): {
  captureCompletedRunWorkspaceDiff: (sessionId: string, completedSession: ChatSession) => void
} {
  const captureCompletedRunWorkspaceDiff = useMemoizedFn(
    (sessionId: string, completedSession: ChatSession): void => {
      const target = resolveWorkspaceCheckpointDiffTarget(completedSession)
      if (!target) return

      if (target.before.roots.isEmpty) {
        applyDiffState(updateSession, sessionId, target.messageId, {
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
            sessionId,
            checkpointId,
            label: 'Run workspace diff',
          })
          deleteSnapshot = after

          if (after.snapshot.roots.isEmpty) {
            applyDiffState(updateSession, sessionId, target.messageId, {
              capturedAt: Date.now(),
              changes: [],
              failedRoots: [],
              error: 'workspace checkpoint capture unavailable',
            })
            return
          }

          const diff = await diffWorkspaceCheckpoint({
            sessionId,
            before: target.before,
            after: after.snapshot,
          })
          applyDiffState(updateSession, sessionId, target.messageId, {
            capturedAt: Date.now(),
            changes: diff.changes,
            failedRoots: diff.failedRoots,
            error: null,
          })
        } catch (error) {
          log.warn('capture completed run workspace diff failed', {
            sessionId,
            messageId: target.messageId,
            error: String(error),
          })
          applyDiffState(updateSession, sessionId, target.messageId, {
            capturedAt: Date.now(),
            changes: [],
            failedRoots: [],
            error: String(error),
          })
        } finally {
          if (deleteSnapshot && !deleteSnapshot.snapshot.roots.isEmpty) {
            await deleteWorkspaceCheckpoints(sessionId, [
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
