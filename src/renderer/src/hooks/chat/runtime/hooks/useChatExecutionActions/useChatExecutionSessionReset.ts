import type { AppLocale } from '@shared/types'
import { useMemoizedFn } from '@hooks/ahooks'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { readMessage } from '@/i18n/core/i18n.shared'

import { createSession } from '../../../state/session/chatSessionState'

interface UseChatExecutionSessionResetParams {
  locale: AppLocale
  streamingRef: { current: boolean }
  pendingClientRequestRef: { current: unknown }
  interruptActiveStream: (summary: string) => void
  updateCurrentSession: (updater: (session: ChatSession) => ChatSession) => void
  bumpConversationVersion: () => void
}

export function useChatExecutionSessionReset({
  locale,
  streamingRef,
  pendingClientRequestRef,
  interruptActiveStream,
  updateCurrentSession,
  bumpConversationVersion,
}: UseChatExecutionSessionResetParams): (bumpVersion: boolean) => void {
  return useMemoizedFn((bumpVersion: boolean): void => {
    if (streamingRef.current) {
      interruptActiveStream(readMessage(locale, 'chat.userStoppedRun'))
    }

    pendingClientRequestRef.current = null

    updateCurrentSession((session) => {
      const clearedSession = createSession(
        session.id,
        session.createdAt,
        session.teamStrategy,
        session.selectedModel,
        session.kind
      )

      return {
        ...clearedSession,
        updatedAt: Date.now(),
      }
    })

    if (bumpVersion) {
      bumpConversationVersion()
    }
  })
}
