/**
 * 聊天页表面：系统共享载荷和浏览器网页视图表面。
 *
 *   useChatPageWorkspaceBrowserSlice
 *   ├─ useChatPageWorkspaceSlice
 *   └─ useChatBrowserWorkspaceSurface   → useBrowserPageStage
 */

import {
  type ChatBrowserWorkspaceSurfaceModel,
  useChatBrowserWorkspaceSurface,
} from '@hooks/chat/browser/useChatBrowserWorkspaceSurface'

import {
  useChatPageWorkspaceSlice,
  type UseChatPageWorkspaceSliceParams,
  type UseChatPageWorkspaceSliceResult,
} from './useChatPageWorkspaceSlice'

export type UseChatPageWorkspaceBrowserSliceParams = UseChatPageWorkspaceSliceParams

export interface UseChatPageWorkspaceBrowserSliceResult
  extends UseChatPageWorkspaceSliceResult {
  browserSurface: ChatBrowserWorkspaceSurfaceModel
}

export function useChatPageWorkspaceBrowserSlice({
  sessionId,
  selectOrCreateBrowserWorkspaceContext,
  workspaceRefreshKey,
}: UseChatPageWorkspaceBrowserSliceParams): UseChatPageWorkspaceBrowserSliceResult {
  const workspace = useChatPageWorkspaceSlice({
    sessionId,
    selectOrCreateBrowserWorkspaceContext,
    workspaceRefreshKey,
  })
  const { workspaceOverview, persistedWorkspace, enterBrowserSite, leaveBrowserSite } = workspace

  const browserSurface = useChatBrowserWorkspaceSurface({
    browserContext: toNullable(workspaceOverview?.browserSiteContext),
    enterBrowserSite,
    leaveBrowserSite,
    persistedBrowserNavigationHistory: persistedWorkspace.browserNavigationHistory,
    persistedBrowserNavigationHistoryIndex: persistedWorkspace.browserNavigationHistoryIndex,
    persistedBrowserSiteUrls: persistedWorkspace.browserSiteUrls,
    sessionId,
  })

  return {
    ...workspace,
    browserSurface,
  }
}
