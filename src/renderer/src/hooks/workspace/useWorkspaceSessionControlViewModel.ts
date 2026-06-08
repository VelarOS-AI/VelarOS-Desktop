import { useMemo } from 'react'
import { isProjectWorkspaceRootSource } from '@velaros/core/constants/workspaceSpaces'

import { useSessionWorkspace } from '@hooks/workspace/useSessionWorkspace'
import { useWorkspaceSessionRootSwitcher } from '@hooks/workspace/useWorkspaceSessionRootSwitcher'
import { useI18n } from '@/i18n'

import {
  getBrowserWorkspaceLabel,
  getWorkspaceRootDisplayName,
  normalizeBrowserWorkspaceUrls,
  sortWorkspaceRoots,
  type WorkspaceSessionControlProps,
  type WorkspaceSessionFlyoutWorkspaceState,
} from '@components/business/workspace/workspaceSessionControl.shared'

export interface UseWorkspaceSessionControlViewModelOptions {
  sessionId: string
  refreshKey?: number
  mode?: WorkspaceSessionControlProps['mode']
  readOnly?: boolean
}

export interface UseWorkspaceSessionControlViewModelResult {
  t: ReturnType<typeof useI18n>['t']
  isLoading: boolean
  isMutating: boolean
  flyoutWorkspace: WorkspaceSessionFlyoutWorkspaceState
  shouldRenderAddOnly: boolean
  pickAndAddRoot: () => Promise<void>
  enterBrowserSite: (url: string) => Promise<void>
  selectWorkspaceRootAndLeaveBrowserSite: (path: string) => Promise<void>
}

export function useWorkspaceSessionControlViewModel({
  sessionId,
  refreshKey,
  mode = 'default',
  readOnly = false,
}: UseWorkspaceSessionControlViewModelOptions): UseWorkspaceSessionControlViewModelResult {
  const { t } = useI18n()
  const {
    overview,
    persistedWorkspace,
    isLoading,
    isMutating,
    error,
    pickAndAddRoot,
    setActiveRoot,
    enterBrowserSite,
    leaveBrowserSite,
  } = useSessionWorkspace(sessionId, refreshKey)
  const allWorkspaceRoots = sortWorkspaceRoots(overview?.workspaceRoots ?? [])
  const projectWorkspaceRoots = allWorkspaceRoots.filter((root) =>
    isProjectWorkspaceRootSource(root.source)
  )
  const workspaceRoots = allWorkspaceRoots
  const browserSiteContext = toNullable(overview?.browserSiteContext)
  const browserSiteUrls = normalizeBrowserWorkspaceUrls([
    browserSiteContext?.url,
    ...persistedWorkspace.browserSiteUrls,
  ])

  const activeRootEntry = toNullable(workspaceRoots.find((root) => root.active))
  const activeRootLabel = browserSiteContext
    ? getBrowserWorkspaceLabel(browserSiteContext.url)
    : activeRootEntry
      ? getWorkspaceRootDisplayName(activeRootEntry)
      : t('workspace.select')
  const flyoutWorkspace = useMemo<WorkspaceSessionFlyoutWorkspaceState>(
    () => ({
      activeRootEntry,
      activeBrowserSiteContext: browserSiteContext,
      activeRootLabel,
      browserSiteUrls,
      error,
      isMutating,
      workspaceRoots,
    }),
    [
      activeRootEntry,
      activeRootLabel,
      browserSiteContext,
      browserSiteUrls,
      error,
      isMutating,
      workspaceRoots,
    ]
  )

  const { selectWorkspaceRootAndLeaveBrowserSite } = useWorkspaceSessionRootSwitcher({
    browserSiteContext,
    activeRootPath: activeRootEntry?.path,
    leaveBrowserSite,
    setActiveRoot,
  })

  const shouldRenderAddOnly =
    !readOnly &&
    mode === 'add-only' &&
    projectWorkspaceRoots.isEmpty &&
    !browserSiteContext &&
    browserSiteUrls.length === 0

  return {
    t,
    isLoading,
    isMutating,
    flyoutWorkspace,
    shouldRenderAddOnly,
    pickAndAddRoot,
    enterBrowserSite,
    selectWorkspaceRootAndLeaveBrowserSite,
  }
}
