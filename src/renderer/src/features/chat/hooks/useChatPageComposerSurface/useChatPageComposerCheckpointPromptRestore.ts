import type { ChatMessage } from '@shared/types'
import { useEffect, useRef } from 'react'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import {
  findCheckpoint,
  resolveCheckpointComposerUserMessage,
} from '@hooks/chat/state/session/conversationCheckpoints.pure'

interface ComposerDraftLike {
  clearMessageDraft: () => void
}

interface UseChatPageComposerCheckpointPromptRestoreParams {
  currentSession: ChatSession
  composerDraftLatest: { current: ComposerDraftLike }
  restoreMessageToInput: (message: Nullable<ChatMessage>) => Promise<void>
}

function buildCheckpointTravelToken(sessionId: string, activeCheckpointId: Nullable<string>): string {
  return `${sessionId}:${activeCheckpointId ?? '__head__'}`
}

function wasTimeTravelingToken(token: string): boolean {
  return token.includes(':') && !token.endsWith('__head__')
}

export function useChatPageComposerCheckpointPromptRestore({
  currentSession,
  composerDraftLatest,
  restoreMessageToInput,
}: UseChatPageComposerCheckpointPromptRestoreParams): void {
  const lastTravelTokenRef = useRef('')

  useEffect(() => {
    lastTravelTokenRef.current = ''
  }, [currentSession.id])

  useEffect(() => {
    const activeCheckpointId = currentSession.checkpoints.activeCheckpointId
    const token = buildCheckpointTravelToken(currentSession.id, activeCheckpointId)

    if (lastTravelTokenRef.current === token) {
      return
    }

    const previousToken = lastTravelTokenRef.current
    lastTravelTokenRef.current = token

    if (!isPresent(activeCheckpointId)) {
      if (wasTimeTravelingToken(previousToken)) {
        composerDraftLatest.current.clearMessageDraft()
      }
      return
    }

    const checkpoint = findCheckpoint(currentSession.checkpoints, activeCheckpointId)
    if (!isPresent(checkpoint)) {
      return
    }

    const headMessages = currentSession.headSnapshot?.messages ?? currentSession.messages
    const userMessage = resolveCheckpointComposerUserMessage(headMessages, checkpoint)
    void restoreMessageToInput(userMessage)
  }, [
    composerDraftLatest,
    currentSession.checkpoints.activeCheckpointId,
    currentSession.checkpoints,
    currentSession.headSnapshot,
    currentSession.id,
    currentSession.messages,
    restoreMessageToInput,
  ])
}
