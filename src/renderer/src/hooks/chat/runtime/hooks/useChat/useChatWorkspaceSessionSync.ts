import { useEffect } from 'react'
import type { DesktopSpaceOverview } from '@velaros/ipc'

import { isPresent } from '@velaros-ai/velaros/core'
import type { Result } from '@velaros-ai/velaros/core/result'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { isSiteBoundSpace } from '@/components/business/workspace/workspaceSpaceDescriptors'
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
  // 浏览器预览地址不属于项目执行绑定，不能用其变化重复同步项目目录。
  const browserSiteUrl =
    isPresent(activeWorkspaceContextSpace) && isSiteBoundSpace(activeWorkspaceContextSpace)
      ? activeWorkspaceContextBrowserSiteUrl
      : null

  useEffect(() => {
    if (!enabled) return

    void syncWorkspaceForActiveChatSession(sessionId, {
      activeWorkspaceContextRootPath,
      activeWorkspaceContextBrowserSiteUrl: browserSiteUrl,
      activeWorkspaceContextSpace,
      spaceSelectionApi,
    })
  }, [
    activeWorkspaceContextRootPath,
    browserSiteUrl,
    activeWorkspaceContextSpace,
    enabled,
    sessionId,
    spaceSelectionApi,
    workspaceVersion,
  ])
}
