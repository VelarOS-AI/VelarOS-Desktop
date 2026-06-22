import { AppError } from '@velaros/core/error'
import type { AppLocale, ChatMessage } from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import {
  captureWorkspaceCheckpoint,
  deleteWorkspaceCheckpoints,
  restoreWorkspaceCheckpoint,
} from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import {
  deleteMemoriesAfterCheckpoint,
  rollbackRemovedMessageFileChanges,
} from '@hooks/chat/runtime/effects/chatExecutionRewindEffects'
import { isChatStreamActive } from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { readMessage } from '@/i18n'
import { resolveHistoryMessageRewindFileEffects } from '@/utils/chat/chatBranchControl.utils'

import {
  genId,
  getActiveSession,
  rewindSessionWorkspaceContextBeforeMessage,
} from '../../../state/session/chatSessionState'
import {
  archiveRewindFutureIntoBranch,
  buildBranchName,
} from '../../../state/session/sessionBranches.pure'

interface UseChatExecutionStopRewindParams {
  locale: AppLocale
  stateRef: { current: ChatState }
  pendingClientRequestRef: { current: any }
  interruptActiveStream: (summary: string) => void
  bumpConversationVersion: () => void
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}

export function useChatExecutionStopRewind({
  locale,
  stateRef,
  pendingClientRequestRef,
  interruptActiveStream,
  bumpConversationVersion,
  updateSession,
}: UseChatExecutionStopRewindParams): {
  stopStreaming: () => void
  rewindToMessage: (
    messageId: string,
    options?: { restoreFiles?: boolean }
  ) => Promise<Nullable<ChatMessage>>
} {
  const stopStreaming = useMemoizedFn((): void => {
    interruptActiveStream(readMessage(locale, 'chat.userStoppedRun'))
  })

  const rewindToMessage = useMemoizedFn(
    async (
      messageId: string,
      options?: { restoreFiles?: boolean }
    ): Promise<Nullable<ChatMessage>> => {
      const currentSession = getActiveSession(stateRef.current)
      const hasActiveRun =
        isChatStreamActive(currentSession.id, currentSession.activeWorkspaceContextId) ||
        currentSession.isStreaming ||
        currentSession.runtime.status === 'running' ||
        currentSession.runtime.status === 'awaiting-confirmation' ||
        currentSession.runtime.status === 'awaiting-input'

      if (hasActiveRun) {
        throw new AppError('VALIDATION', readMessage(locale, 'chat.rewindWhileActive'))
      }

      const rewindedAt = Date.now()
      const checkpoint = rewindSessionWorkspaceContextBeforeMessage(
        currentSession,
        currentSession.activeWorkspaceContextId,
        messageId,
        rewindedAt
      )
      if (!checkpoint) {
        throw new AppError('NOT_FOUND', readMessage(locale, 'chat.rewindMessageNotFound'))
      }
      const rewoundMessage = toNullable(checkpoint.removedMessages[0])
      const hasWorkspaceCheckpoint =
        isPresent(checkpoint.workspaceCheckpoint) &&
        !checkpoint.workspaceCheckpoint.workspaceSnapshot.roots.isEmpty
      const fileEffects = resolveHistoryMessageRewindFileEffects(
        currentSession,
        {
          hasWorkspaceCheckpoint,
        },
        options
      )
      const archiveFutureBranch =
        isPresent(currentSession.workspaceSourceRoot) && checkpoint.removedMessageCount > 0
      const futureBranchCreatedAt = Date.now()
      const futureBranchId = archiveFutureBranch ? genId() : null
      const futureWorkspaceCheckpointId = archiveFutureBranch ? genId() : null
      const futureBranchName = buildBranchName(currentSession.title, futureBranchCreatedAt)
      const futureWorkspace =
        archiveFutureBranch && futureWorkspaceCheckpointId
          ? await captureWorkspaceCheckpoint({
              sessionId: currentSession.id,
              checkpointId: futureWorkspaceCheckpointId,
              label: futureBranchName,
              rootPath: currentSession.projectRef,
            })
          : null

      if (fileEffects.restoreCheckpoint && checkpoint.workspaceCheckpoint) {
        await restoreWorkspaceCheckpoint(
          currentSession.id,
          checkpoint.workspaceCheckpoint.workspaceSnapshot
        )
      }
      if (fileEffects.rollbackFileChanges) {
        await rollbackRemovedMessageFileChanges(currentSession.id, checkpoint.removedMessages)
      }
      await deleteMemoriesAfterCheckpoint(
        currentSession.id,
        checkpoint.cutoffTimestamp,
        currentSession.activeWorkspaceContextId
      )

      pendingClientRequestRef.current = null
      updateSession(currentSession.id, (session) => {
        const nextCheckpoint = rewindSessionWorkspaceContextBeforeMessage(
          session,
          currentSession.activeWorkspaceContextId,
          messageId,
          rewindedAt
        )
        if (!nextCheckpoint) return session

        const rewoundSession = {
          ...nextCheckpoint.session,
          contextView: null,
          contextViewStore: {
            ...nextCheckpoint.session.contextViewStore,
            activeViewId: null,
            views: [],
          },
        }

        if (!archiveFutureBranch || !futureBranchId) return rewoundSession

        return archiveRewindFutureIntoBranch(session, {
          id: futureBranchId,
          name: futureBranchName,
          rewoundSession,
          forkedFromCheckpointId: toNullable(nextCheckpoint.workspaceCheckpoint?.id),
          currentWorkspace: futureWorkspace
            ? {
                snapshot: futureWorkspace.snapshot,
                checkpointId: futureWorkspace.supported ? futureWorkspaceCheckpointId : null,
              }
            : undefined,
          now: futureBranchCreatedAt,
        })
      })
      if (!archiveFutureBranch && !checkpoint.evictedCheckpoints.isEmpty) {
        void deleteWorkspaceCheckpoints(
          currentSession.id,
          checkpoint.evictedCheckpoints.map((entry) => ({
            checkpointId: entry.id,
            snapshot: entry.workspaceSnapshot,
          }))
        )
      }
      bumpConversationVersion()

      return rewoundMessage
    }
  )

  return { stopStreaming, rewindToMessage }
}
