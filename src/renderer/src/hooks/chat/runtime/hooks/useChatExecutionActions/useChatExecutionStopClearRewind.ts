import { AppError } from '@shared/error'
import type { AppLocale, ChatMessage } from '@shared/types'
import { useMemoizedFn } from '@hooks/ahooks'
import {
  deleteMemoriesAfterCheckpoint,
  rollbackRemovedMessageFileChanges,
} from '@hooks/chat/runtime/effects/chatExecutionRewindEffects'
import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { readMessage } from '@/i18n/core/i18n.shared'

import { getActiveSession, rewindSessionBeforeMessage } from '../../../state/session/chatSessionState'

interface UseChatExecutionStopClearRewindParams {
  locale: AppLocale
  stateRef: { current: ChatState }
  streamingRef: { current: boolean }
  pendingClientRequestRef: { current: unknown }
  interruptActiveStream: (summary: string) => void
  resetActiveSession: (bumpVersion: boolean) => void
  bumpConversationVersion: () => void
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}

export function useChatExecutionStopClearRewind({
  locale,
  stateRef,
  streamingRef,
  pendingClientRequestRef,
  interruptActiveStream,
  resetActiveSession,
  bumpConversationVersion,
  updateSession,
}: UseChatExecutionStopClearRewindParams): {
  stopStreaming: () => void
  clearMessages: () => Promise<void>
  rewindToMessage: (messageId: string) => Promise<ChatMessage | null>
} {
  const stopStreaming = useMemoizedFn((): void => {
    interruptActiveStream(readMessage(locale, 'chat.userStoppedRun'))
  })

  const clearMessages = useMemoizedFn(async (): Promise<void> => {
    if (streamingRef.current) {
      throw new AppError('VALIDATION', readMessage(locale, 'topBar.clearWhileStreaming'))
    }

    resetActiveSession(true)
  })

  const rewindToMessage = useMemoizedFn(
    async (messageId: string): Promise<ChatMessage | null> => {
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
      const rewoundMessage = checkpoint.removedMessages[0] ?? null

      await rollbackRemovedMessageFileChanges(currentSession.id, checkpoint.removedMessages)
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

  return { stopStreaming, clearMessages, rewindToMessage }
}
