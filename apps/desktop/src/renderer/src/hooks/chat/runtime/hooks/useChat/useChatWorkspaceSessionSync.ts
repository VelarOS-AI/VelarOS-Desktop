import { useEffect } from 'react'
import type { Result } from '@velaros-ai/core/result'

import type { DesktopSpaceOverview } from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

interface DesktopSpaceSyncApi {
  desktop: { getDesktopSpaceOverview: (sessionId: string) => Promise<Result<DesktopSpaceOverview>> }
  project: {
    setActiveProjectRoot: (sessionId: string, path: string) => Promise<Result<DesktopSpaceOverview>>
  }
  system: { setSystemWorkspaceActive: (sessionId: string) => Promise<Result<DesktopSpaceOverview>> }
  browser: {
    enterBrowserSite: (sessionId: string, url: string) => Promise<Result<DesktopSpaceOverview>>
  }
}

export function useChatWorkspaceSessionSyncEffect(params: {
  enabled: boolean
  sessionId: string
  workspaceVersion: number
  activeWorkspaceContextRootPath?: LooseOptional<string>
  activeWorkspaceContextBrowserSiteUrl?: LooseOptional<string>
  activeWorkspaceContextSpace?: LooseOptional<WorkspaceSpaceKind>
  spaceSelectionApi?: DesktopSpaceSyncApi
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
}): void {
  const {
    enabled,
    sessionId,
    workspaceVersion,
    activeWorkspaceContextRootPath,
    activeWorkspaceContextBrowserSiteUrl,
    activeWorkspaceContextSpace,
    spaceSelectionApi,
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
        spaceSelectionApi,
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
    spaceSelectionApi,
    workspaceVersion,
  ])
}
