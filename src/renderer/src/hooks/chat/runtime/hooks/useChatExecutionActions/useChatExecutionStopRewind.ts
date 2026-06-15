import { AppError } from '@velaros/core/error'
import type { AppLocale, ChatMessage } from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import { restoreWorkspaceCheckpoint } from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import {
  deleteMemoriesAfterCheckpoint,
  rollbackRemovedMessageFileChanges,
} from '@hooks/chat/runtime/effects/chatExecutionRewindEffects'
import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { readMessage } from '@/i18n'
import { resolveHistoryMessageRewindFileEffects } from '@/utils/chat/chatBranchControl.utils'

import {
  getActiveSession,
  rewindSessionBeforeMessage,
} from '../../../state/session/chatSessionState'

interface UseChatExecutionStopRewindParams {
  locale: AppLocale
  stateRef: { current: ChatState }
  streamingRef: { current: boolean }
  pendingClientRequestRef: { current: any }
  interruptActiveStream: (summary: string) => void
  bumpConversationVersion: () => void
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}

export function useChatExecutionStopRewind({
  locale,
  stateRef,
  streamingRef,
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
        streamingRef.current ||
        currentSession.isStreaming ||
        currentSession.runtime.status === 'running' ||
        currentSession.runtime.status === 'awaiting-confirmation' ||
        currentSession.runtime.status === 'awaiting-input'

      if (hasActiveRun) {
        throw new AppError('VALIDATION', readMessage(locale, 'chat.rewindWhileActive'))
      }

      const checkpoint = rewindSessionBeforeMessage(currentSession, messageId)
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
      updateSession(currentSession.id, (session) => {
        const nextCheckpoint = rewindSessionBeforeMessage(session, messageId)
        return nextCheckpoint
          ? {
              ...nextCheckpoint.session,
              contextView: null,
              contextViewStore: {
                ...nextCheckpoint.session.contextViewStore,
                activeViewId: null,
                views: [],
              },
            }
          : session
      })
      bumpConversationVersion()

      return rewoundMessage
    }
  )

  return { stopStreaming, rewindToMessage }
}
