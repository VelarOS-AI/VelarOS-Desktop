// Agent 表面共享会话资源映射；不实例化浏览器页面舞台。
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'

export interface UseAgentSurfaceWorkspaceParams {
  sessionId: string
  workspaceRefreshKey: number
}

export interface UseAgentSurfaceWorkspaceResult {
  workspaceOverview: ReturnType<typeof useSessionWorkspace>['overview']
  persistedWorkspace: ReturnType<typeof useSessionWorkspace>['persistedWorkspace']
  isWorkspaceMutating: ReturnType<typeof useSessionWorkspace>['isMutating']
  enterBrowserSite: ReturnType<typeof useSessionWorkspace>['enterBrowserSite']
  leaveBrowserSite: ReturnType<typeof useSessionWorkspace>['leaveBrowserSite']
}

export function useAgentSurfaceWorkspace({
  sessionId,
  workspaceRefreshKey,
}: UseAgentSurfaceWorkspaceParams): UseAgentSurfaceWorkspaceResult {
  const {
    overview: workspaceOverview,
    persistedWorkspace,
    isMutating: isWorkspaceMutating,
    enterBrowserSite,
    leaveBrowserSite,
  } = useSessionWorkspace(sessionId, workspaceRefreshKey)

  return {
    workspaceOverview,
    persistedWorkspace,
    isWorkspaceMutating,
    enterBrowserSite,
    leaveBrowserSite,
  }
}
