import { useEffect } from 'react'

import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { syncWorkspaceForActiveChatSession } from '@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'

export function useChatWorkspaceSessionSyncEffect(params: {
  enabled: boolean
  sessionId: string
  workspaceVersion: number
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
  getSession: () => ChatSession
}): void {
  const {
    enabled,
    sessionId,
    workspaceVersion,
    ensureSessionWorkspacePayloadsHydrated,
    getSession,
  } = params

  useEffect(() => {
    if (!enabled) {
      return
    }

    void syncWorkspaceForActiveChatSession(sessionId, {
      ensureWorkspacePayloadsHydrated: ensureSessionWorkspacePayloadsHydrated,
      getSession,
    })
  }, [
    enabled,
    ensureSessionWorkspacePayloadsHydrated,
    getSession,
    sessionId,
    workspaceVersion,
  ])
}
