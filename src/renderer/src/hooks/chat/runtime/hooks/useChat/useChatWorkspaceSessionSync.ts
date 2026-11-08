import { useEffect } from 'react'
import type { DesktopSpaceOverview } from '@velaros/ipc'

import type { Result } from '@velaros-ai/velaros/core/result'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { syncWorkspaceForActiveChatSession } from '@/hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'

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
}): void {
  const {
    enabled,
    sessionId,
    workspaceVersion,
    activeWorkspaceContextRootPath,
    activeWorkspaceContextBrowserSiteUrl,
    activeWorkspaceContextSpace,
    spaceSelectionApi,
  } = params

  useEffect(() => {
    if (!enabled) return

    void syncWorkspaceForActiveChatSession(sessionId, {
      activeWorkspaceContextRootPath,
      activeWorkspaceContextBrowserSiteUrl,
      activeWorkspaceContextSpace,
      spaceSelectionApi,
    })
  }, [
    activeWorkspaceContextRootPath,
    activeWorkspaceContextBrowserSiteUrl,
    activeWorkspaceContextSpace,
    enabled,
    sessionId,
    spaceSelectionApi,
    workspaceVersion,
  ])
}
