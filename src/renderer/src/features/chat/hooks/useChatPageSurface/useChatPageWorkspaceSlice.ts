import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'

export interface UseChatPageWorkspaceSliceParams {
  sessionId: string
  workspaceRefreshKey: number
}

export interface UseChatPageWorkspaceSliceResult {
  workspaceOverview: ReturnType<typeof useSessionWorkspace>['overview']
  persistedWorkspace: ReturnType<typeof useSessionWorkspace>['persistedWorkspace']
  isWorkspaceMutating: ReturnType<typeof useSessionWorkspace>['isMutating']
  enterBrowserSite: ReturnType<typeof useSessionWorkspace>['enterBrowserSite']
  leaveBrowserSite: ReturnType<typeof useSessionWorkspace>['leaveBrowserSite']
}

export function useChatPageWorkspaceSlice({
  sessionId,
  workspaceRefreshKey,
}: UseChatPageWorkspaceSliceParams): UseChatPageWorkspaceSliceResult {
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
