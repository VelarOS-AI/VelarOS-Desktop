import { AppError } from '@velaros/core/error'
import type { AppLocale, ChatMessage } from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import {
  deleteWorkspaceCheckpoints,
  restoreWorkspaceCheckpoint,
} from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import {
  deleteMemoriesAfterCheckpoint,
  rollbackRemovedMessageFileChanges,
} from '@hooks/chat/runtime/effects/chatExecutionRewindEffects'
import { isChatSessionBusy } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import { getChatState, updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import { isChatStreamActive } from '@hooks/chat/runtime/models/chatStreamingStore'
import { readMessage } from '@/i18n'
import { resolveHistoryMessageRewindFileEffects } from '@/utils/chat/chatHistoryRewind.utils'

import {
  getActiveSession,
  rewindSessionWorkspaceContextBeforeMessage,
} from '../../../state/session/chatSessionState'

interface UseChatExecutionStopRewindParams {
  locale: AppLocale
  pendingClientRequestRef: { current: any }
  interruptActiveStream: (
    summary: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => void
  bumpConversationVersion: () => void
}

export function useChatExecutionStopRewind({
  locale,
  pendingClientRequestRef,
  interruptActiveStream,
  bumpConversationVersion,
}: UseChatExecutionStopRewindParams): {
  stopStreaming: (options?: { sessionId?: LooseOptional<string> }) => void
  rewindToMessage: (
    messageId: string,
    options?: { restoreFiles?: boolean; sessionId?: LooseOptional<string> }
  ) => Promise<Nullable<ChatMessage>>
} {
  const stopStreaming = useMemoizedFn((options?: { sessionId?: LooseOptional<string> }): void => {
    interruptActiveStream(readMessage(locale, 'chat.userStoppedRun'), options)
  })

  const rewindToMessage = useMemoizedFn(
    async (
      messageId: string,
      options?: { restoreFiles?: boolean; sessionId?: LooseOptional<string> }
    ): Promise<Nullable<ChatMessage>> => {
      const targetSessionId = toNullable(options?.sessionId?.trim())
      const currentSession =
        (targetSessionId
          ? getChatState().sessions.find((session) => session.id === targetSessionId)
          : null) ?? getActiveSession(getChatState())
      const hasActiveRun =
        isChatStreamActive(currentSession.id) || isChatSessionBusy(currentSession)

      if (hasActiveRun) {
        throw new AppError('VALIDATION', readMessage(locale, 'chat.rewindWhileActive'))
      }

      const rewindedAt = Date.now()
      const checkpoint = rewindSessionWorkspaceContextBeforeMessage(
        currentSession,
        currentSession.id,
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

      if (fileEffects.restoreCheckpoint && checkpoint.workspaceCheckpoint) {
        await restoreWorkspaceCheckpoint(
          currentSession.id,
          checkpoint.workspaceCheckpoint.workspaceSnapshot
        )
      }
      if (fileEffects.rollbackFileChanges) {
        await rollbackRemovedMessageFileChanges(currentSession.id, checkpoint.removedMessages)
      }
      await deleteMemoriesAfterCheckpoint(currentSession.id, checkpoint.cutoffTimestamp)

      pendingClientRequestRef.current = null
      updateChatSession(currentSession.id, (session) => {
        const nextCheckpoint = rewindSessionWorkspaceContextBeforeMessage(
          session,
          currentSession.id,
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
        return rewoundSession
      })
      if (!checkpoint.evictedCheckpoints.isEmpty) {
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
