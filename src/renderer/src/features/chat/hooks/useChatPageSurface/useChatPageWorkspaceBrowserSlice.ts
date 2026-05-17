/**
 * Chat page surface — session workspace payloads plus browser webview surface.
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
  workspaceRefreshKey: number
}

export interface UseChatPageWorkspaceBrowserSliceResult {
  workspaceOverview: ReturnType<typeof useSessionWorkspace>['overview']
  persistedWorkspace: ReturnType<typeof useSessionWorkspace>['persistedWorkspace']
  isWorkspaceMutating: ReturnType<typeof useSessionWorkspace>['isMutating']
  enterBrowserSite: ReturnType<typeof useSessionWorkspace>['enterBrowserSite']
  leaveBrowserSite: ReturnType<typeof useSessionWorkspace>['leaveBrowserSite']
  browserSurface: ChatBrowserWorkspaceSurfaceModel
}

export function useChatPageWorkspaceBrowserSlice({
  sessionId,
  workspaceRefreshKey,
}: UseChatPageWorkspaceBrowserSliceParams): UseChatPageWorkspaceBrowserSliceResult {
  const {
    overview: workspaceOverview,
    persistedWorkspace,
    isMutating: isWorkspaceMutating,
    enterBrowserSite,
    leaveBrowserSite,
  } = useSessionWorkspace(sessionId, workspaceRefreshKey)

  const browserSurface = useChatBrowserWorkspaceSurface({
    browserContext: (isPresent(workspaceOverview?.browserSiteContext) ? workspaceOverview?.browserSiteContext : null),
    enterBrowserSite,
    leaveBrowserSite,
    persistedBrowserNavigationHistory: persistedWorkspace.browserNavigationHistory,
    persistedBrowserNavigationHistoryIndex: persistedWorkspace.browserNavigationHistoryIndex,
    persistedBrowserSiteUrls: persistedWorkspace.browserSiteUrls,
    sessionId,
  })

  return {
    workspaceOverview,
    persistedWorkspace,
    isWorkspaceMutating,
    enterBrowserSite,
    leaveBrowserSite,
    browserSurface,
  }
}
