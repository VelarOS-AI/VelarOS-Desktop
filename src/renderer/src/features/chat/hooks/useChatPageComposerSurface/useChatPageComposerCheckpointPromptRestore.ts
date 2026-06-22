import { useEffect, useRef } from 'react'

import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'

interface ComposerDraftLike {
  clearMessageDraft: () => void
}

interface UseChatPageComposerCheckpointPromptRestoreParams {
  currentSession: ChatSession
  composerDraftLatest: { current: ComposerDraftLike }
}

function buildCheckpointTravelToken(
  session: Pick<ChatSession, 'id' | 'activeWorkspaceContextId'>,
  activeCheckpointId: Nullable<string>
): string {
  const workspaceContextId = session.activeWorkspaceContextId.trim()
  const scopeId = workspaceContextId.isBlank
    ? session.id
    : `${session.id}:workspace:${workspaceContextId}`
  const checkpointId = activeCheckpointId?.trim() || '__head__'

  return `${scopeId}:${checkpointId}`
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
  }, [currentSession.activeWorkspaceContextId, currentSession.id])

  useEffect(() => {
    const activeCheckpointId = currentSession.checkpoints.activeCheckpointId
    const token = buildCheckpointTravelToken(currentSession, activeCheckpointId)

    if (lastTravelTokenRef.current === token) return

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
    currentSession.activeWorkspaceContextId,
    currentSession.id,
  ])
}
