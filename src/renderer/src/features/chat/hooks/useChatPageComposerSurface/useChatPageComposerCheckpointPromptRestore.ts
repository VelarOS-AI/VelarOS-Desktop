import { useEffect, useRef } from 'react'

import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'

interface ComposerDraftLike {
  clearMessageDraft: () => void
}

interface UseChatPageComposerCheckpointPromptRestoreParams {
  currentSession: ChatSession
  composerDraftLatest: { current: ComposerDraftLike }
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
  }, [
    composerDraftLatest,
    currentSession.checkpoints.activeCheckpointId,
    currentSession.id,
  ])
}
