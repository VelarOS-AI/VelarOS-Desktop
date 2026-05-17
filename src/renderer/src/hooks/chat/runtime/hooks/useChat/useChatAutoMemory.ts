import { useEffect } from 'react'
import type { MutableRefObject } from 'react'

import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { rendererIpc } from '@/ipc'

import {
  collectCompletedAssistantMessageIds,
  findQuestionForAssistant,
  hasMemorySaveCard,
  readMessageText,
} from './pure'

export function useChatAutoMemoryFromAssistantEffect(params: {
  autoMemoryEnabled: boolean
  sessions: ChatSession[]
  completedAssistantIdsRef: MutableRefObject<Set<string> | null>
}): void {
  const { autoMemoryEnabled, sessions, completedAssistantIdsRef } = params

  useEffect(() => {
    const completedIds = collectCompletedAssistantMessageIds(sessions)
    const seenIds = completedAssistantIdsRef.current

    if (!seenIds) {
      completedAssistantIdsRef.current = completedIds
      return
    }

    for (const session of sessions) {
      for (const [assistantIndex, assistantMessage] of session.messages.entries()) {
        if (
          assistantMessage.role !== 'assistant' ||
          !completedIds.has(assistantMessage.id) ||
          seenIds.has(assistantMessage.id)
        ) {
          continue
        }

        seenIds.add(assistantMessage.id)
        if (
          !autoMemoryEnabled ||
          !rendererIpc.createMemoryFromChatQaBackground ||
          hasMemorySaveCard(assistantMessage)
        ) {
          continue
        }

        const questionMessage = findQuestionForAssistant(session.messages, assistantIndex)
        if (!questionMessage) {
          continue
        }

        const question = readMessageText(questionMessage).trim()
        const answer = readMessageText(assistantMessage).trim()
        if (!question || !answer) {
          continue
        }

        void rendererIpc
          .createMemoryFromChatQaBackground({
            sessionId: session.id,
            userMessageId: questionMessage.id,
            assistantMessageId: assistantMessage.id,
            question,
            answer,
            trigger: 'model',
          })
          .then((result) => {
            if (!result.ok) {
              seenIds.delete(assistantMessage.id)
            }
          })
          .catch(() => {
            seenIds.delete(assistantMessage.id)
          })
      }
    }
  }, [autoMemoryEnabled, sessions])
}
