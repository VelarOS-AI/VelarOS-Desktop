import { useEffect } from 'react'

export function useChatWorkspaceSessionSyncEffect(params: {
  enabled: boolean
  sessionId: string
  workspaceVersion: number
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
}): void {
  const { enabled, sessionId, workspaceVersion, ensureSessionWorkspacePayloadsHydrated } = params

  useEffect(() => {
    if (!enabled) return

    let cancelled = false

    void import('@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge').then((module) => {
      if (cancelled) return

      void module.syncWorkspaceForActiveChatSession(sessionId, {
        ensureWorkspacePayloadsHydrated: ensureSessionWorkspacePayloadsHydrated,
      })
    })

    return () => {
      cancelled = true
    }
  }, [enabled, ensureSessionWorkspacePayloadsHydrated, sessionId, workspaceVersion])
}
