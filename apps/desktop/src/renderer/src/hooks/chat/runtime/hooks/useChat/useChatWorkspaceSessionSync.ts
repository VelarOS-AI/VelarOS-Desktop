import { useEffect } from 'react'
import type { Result } from '@velaros-ai/core/result'
import type { SystemOverview } from '@velaros-ai/system-tools/contracts'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

interface WorkspaceRootSyncApi {
  getSystemOverview?: (sessionId: string) => Promise<Result<SystemOverview>>
  setActiveWorkspaceRoot: (sessionId: string, path: string) => Promise<Result<SystemOverview>>
  setSystemWorkspaceActive?: (sessionId: string) => Promise<Result<SystemOverview>>
  enterBrowserSite?: (sessionId: string, url: string) => Promise<Result<SystemOverview>>
}

export function useChatWorkspaceSessionSyncEffect(params: {
  enabled: boolean
  sessionId: string
  workspaceVersion: number
  activeWorkspaceContextRootPath?: LooseOptional<string>
  activeWorkspaceContextBrowserSiteUrl?: LooseOptional<string>
  activeWorkspaceContextSpace?: LooseOptional<WorkspaceSpaceKind>
  workspaceRootApi?: WorkspaceRootSyncApi
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
}): void {
  const {
    enabled,
    sessionId,
    workspaceVersion,
    activeWorkspaceContextRootPath,
    activeWorkspaceContextBrowserSiteUrl,
    activeWorkspaceContextSpace,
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
        activeWorkspaceContextBrowserSiteUrl,
        activeWorkspaceContextSpace,
        workspaceRootApi,
      })
    })

    return () => {
      cancelled = true
    }
  }, [
    activeWorkspaceContextRootPath,
    activeWorkspaceContextBrowserSiteUrl,
    activeWorkspaceContextSpace,
    enabled,
    ensureSessionWorkspacePayloadsHydrated,
    sessionId,
    workspaceRootApi,
    workspaceVersion,
  ])
}
