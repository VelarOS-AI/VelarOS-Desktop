// 需要网页舞台的 Agent 表面在这里组合资源和页面控制，不经工作台私有聚合。
import { toNullable } from '@velaros-ai/velaros/core'

import {
  type ChatBrowserWorkspaceSurfaceModel,
  useChatBrowserWorkspaceSurface,
} from '@/features/browser/hooks/useChatBrowserWorkspaceSurface'

import {
  useAgentSurfaceWorkspace,
  type UseAgentSurfaceWorkspaceParams,
  type UseAgentSurfaceWorkspaceResult,
} from './useAgentSurfaceWorkspace'

interface UseAgentSurfaceWorkspaceBrowserResult extends UseAgentSurfaceWorkspaceResult {
  browserSurface: ChatBrowserWorkspaceSurfaceModel
}

export function useAgentSurfaceWorkspaceBrowser({
  sessionId,
  workspaceRefreshKey,
}: UseAgentSurfaceWorkspaceParams): UseAgentSurfaceWorkspaceBrowserResult {
  const workspace = useAgentSurfaceWorkspace({ sessionId, workspaceRefreshKey })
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
  return { ...workspace, browserSurface }
}
