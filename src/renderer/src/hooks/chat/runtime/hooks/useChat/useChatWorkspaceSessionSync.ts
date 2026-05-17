import { useEffect } from 'react'

import { syncWorkspaceForActiveChatSession } from '@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'

export function useChatWorkspaceSessionSyncEffect(params: {
  enabled: boolean
  sessionId: string
  workspaceVersion: number
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
}): void {
  const {
    enabled,
    sessionId,
    workspaceVersion,
    ensureSessionWorkspacePayloadsHydrated,
  } = params

  useEffect(() => {
    if (!enabled) {
      return
    }

    void syncWorkspaceForActiveChatSession(sessionId, {
      ensureWorkspacePayloadsHydrated: ensureSessionWorkspacePayloadsHydrated,
    })
  }, [
    enabled,
    ensureSessionWorkspacePayloadsHydrated,
    sessionId,
    workspaceVersion,
  ])
}
