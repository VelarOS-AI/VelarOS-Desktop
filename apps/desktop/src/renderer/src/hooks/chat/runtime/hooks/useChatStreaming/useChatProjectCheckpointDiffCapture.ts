import { isEmpty, Log } from '@velaros-ai/core'

import { useMemoizedFn } from '@hooks/ahooks'
import {
  captureProjectCheckpoint,
  deleteProjectCheckpoints,
  diffProjectCheckpoint,
} from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import type { WithWorkspaceMutationLock } from '@hooks/chat/runtime/hooks/workspaceMutationLock'
import { updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import type {
  ChatMessageProjectCheckpointDiff,
  ChatSession,
} from '@hooks/chat/runtime/models/chatTypes'

import {
  applyProjectCheckpointDiffToRunMarker,
  resolveProjectCheckpointDiffTarget,
} from '../../../state/session/chatProjectCheckpointDiff.pure'
import { genId } from '../../../state/session/chatSessionState'

const log = Log.tag('chat-workspace-checkpoint-diff')

interface UseChatProjectCheckpointDiffCaptureOptions {
  runWorkspaceMutationQueued: WithWorkspaceMutationLock
}

function applyDiffState(
  sessionId: string,
  messageId: string,
  diff: ChatMessageProjectCheckpointDiff
): void {
  updateChatSession(sessionId, (session) =>
    applyProjectCheckpointDiffToRunMarker(session, messageId, diff)
  )
}

export function useChatProjectCheckpointDiffCapture({
  runWorkspaceMutationQueued,
}: UseChatProjectCheckpointDiffCaptureOptions): {
  captureCompletedRunWorkspaceDiff: (streamScopeId: string, completedSession: ChatSession) => void
} {
  const captureCompletedRunWorkspaceDiff = useMemoizedFn(
    (streamScopeId: string, completedSession: ChatSession): void => {
      const target = resolveProjectCheckpointDiffTarget(completedSession)
      if (!target) return
      // member=session：stream scope key 即成员会话 id。
      const sourceSessionId = streamScopeId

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
        let deleteSnapshot: Nullable<Awaited<ReturnType<typeof captureProjectCheckpoint>>> = null

        try {
          const after = await captureProjectCheckpoint({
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

          const diff = await diffProjectCheckpoint({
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
            await deleteProjectCheckpoints(sourceSessionId, [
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
