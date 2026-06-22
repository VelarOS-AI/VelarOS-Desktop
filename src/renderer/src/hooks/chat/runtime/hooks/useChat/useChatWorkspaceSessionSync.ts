import { useEffect } from 'react'

import type { Result } from '@velaros/core/result'
import type { SystemOverview } from '@velaros/core/types'

interface WorkspaceRootSyncApi {
  setActiveWorkspaceRoot: (sessionId: string, path: string) => Promise<Result<SystemOverview>>
}

export function useChatWorkspaceSessionSyncEffect(params: {
  enabled: boolean
  sessionId: string
  workspaceVersion: number
  activeWorkspaceContextRootPath?: LooseOptional<string>
  workspaceRootApi?: WorkspaceRootSyncApi
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
}): void {
  const {
    enabled,
    sessionId,
    workspaceVersion,
    activeWorkspaceContextRootPath,
    workspaceRootApi,
    ensureSessionWorkspacePayloadsHydrated,
  } = params

  useEffect(() => {
    if (!enabled) return

    let cancelled = false

    void import('@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge').then((module) => {
      if (cancelled) return

      void module.syncWorkspaceForActiveChatSession(sessionId, {
        ensureWorkspacePayloadsHydrated: ensureSessionWorkspacePayloadsHydrated,
        activeWorkspaceContextRootPath,
        workspaceRootApi,
      })
    })

    return () => {
      cancelled = true
    }
  }, [
    activeWorkspaceContextRootPath,
    enabled,
    ensureSessionWorkspacePayloadsHydrated,
    sessionId,
    workspaceRootApi,
    workspaceVersion,
  ])
}
