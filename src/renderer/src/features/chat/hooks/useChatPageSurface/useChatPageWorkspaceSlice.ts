import { useCallback } from 'react'

import { useSessionWorkspace } from '@hooks/workspace/useSessionWorkspace'

export interface UseChatPageWorkspaceSliceParams {
  sessionId: string
  workspaceRefreshKey: number
  selectOrCreateBrowserWorkspaceContext?: (
    url?: LooseOptional<string>,
    contextId?: LooseOptional<string>
  ) => boolean
}

export interface UseChatPageWorkspaceSliceResult {
  workspaceOverview: ReturnType<typeof useSessionWorkspace>['overview']
  persistedWorkspace: ReturnType<typeof useSessionWorkspace>['persistedWorkspace']
  isWorkspaceMutating: ReturnType<typeof useSessionWorkspace>['isMutating']
  enterBrowserSite: ReturnType<typeof useSessionWorkspace>['enterBrowserSite']
  leaveBrowserSite: ReturnType<typeof useSessionWorkspace>['leaveBrowserSite']
  setActiveRoot: ReturnType<typeof useSessionWorkspace>['setActiveRoot']
  setSystemWorkspaceActive: ReturnType<typeof useSessionWorkspace>['setSystemWorkspaceActive']
}

export function useChatPageWorkspaceSlice({
  sessionId,
  selectOrCreateBrowserWorkspaceContext,
  workspaceRefreshKey,
}: UseChatPageWorkspaceSliceParams): UseChatPageWorkspaceSliceResult {
  const {
    overview: workspaceOverview,
    persistedWorkspace,
    isMutating: isWorkspaceMutating,
    enterBrowserSite,
    leaveBrowserSite,
    setActiveRoot,
    setSystemWorkspaceActive,
  } = useSessionWorkspace(sessionId, workspaceRefreshKey)
  const enterBrowserWorkspaceSite = useCallback(
    async (url: string): Promise<void> => {
      selectOrCreateBrowserWorkspaceContext?.(url)
      await enterBrowserSite(url)
    },
    [enterBrowserSite, selectOrCreateBrowserWorkspaceContext]
  )

  return {
    workspaceOverview,
    persistedWorkspace,
    isWorkspaceMutating,
    enterBrowserSite: enterBrowserWorkspaceSite,
    leaveBrowserSite,
    setActiveRoot,
    setSystemWorkspaceActive,
  }
}
