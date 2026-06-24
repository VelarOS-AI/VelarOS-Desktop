/**
 * 聊天页表面：系统共享载荷和浏览器网页视图表面。
 *
 *   useChatPageWorkspaceBrowserSlice
 *   ├─ useSessionWorkspace
 *   └─ useChatBrowserWorkspaceSurface   → useBrowserPageStage
 */

import type { ChatBrowserWorkspaceSurfaceModel } from '@hooks/chat/browser/useChatBrowserWorkspaceSurface'
import { useChatBrowserWorkspaceSurface } from '@hooks/chat/browser/useChatBrowserWorkspaceSurface'
import { useSessionWorkspace } from '@hooks/workspace/useSessionWorkspace'

export interface UseChatPageWorkspaceBrowserSliceParams {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  workspaceRefreshKey: number
}

export interface UseChatPageWorkspaceBrowserSliceResult {
  workspaceOverview: ReturnType<typeof useSessionWorkspace>['overview']
  persistedWorkspace: ReturnType<typeof useSessionWorkspace>['persistedWorkspace']
  isWorkspaceMutating: ReturnType<typeof useSessionWorkspace>['isMutating']
  enterBrowserSite: ReturnType<typeof useSessionWorkspace>['enterBrowserSite']
  leaveBrowserSite: ReturnType<typeof useSessionWorkspace>['leaveBrowserSite']
  setActiveRoot: ReturnType<typeof useSessionWorkspace>['setActiveRoot']
  setSystemWorkspaceActive: ReturnType<typeof useSessionWorkspace>['setSystemWorkspaceActive']
  browserSurface: ChatBrowserWorkspaceSurfaceModel
}

export function useChatPageWorkspaceBrowserSlice({
  sessionId,
  workspaceContextId,
  workspaceRefreshKey,
}: UseChatPageWorkspaceBrowserSliceParams): UseChatPageWorkspaceBrowserSliceResult {
  const {
    overview: workspaceOverview,
    persistedWorkspace,
    isMutating: isWorkspaceMutating,
    enterBrowserSite,
    leaveBrowserSite,
    setActiveRoot,
    setSystemWorkspaceActive,
  } = useSessionWorkspace(sessionId, workspaceRefreshKey)

  const browserSurface = useChatBrowserWorkspaceSurface({
    browserContext: (toNullable(workspaceOverview?.browserSiteContext)),
    enterBrowserSite,
    leaveBrowserSite,
    persistedBrowserNavigationHistory: persistedWorkspace.browserNavigationHistory,
    persistedBrowserNavigationHistoryIndex: persistedWorkspace.browserNavigationHistoryIndex,
    persistedBrowserSiteUrls: persistedWorkspace.browserSiteUrls,
    sessionId,
    workspaceContextId,
  })

  return {
    workspaceOverview,
    persistedWorkspace,
    isWorkspaceMutating,
    enterBrowserSite,
    leaveBrowserSite,
    setActiveRoot,
    setSystemWorkspaceActive,
    browserSurface,
  }
}
