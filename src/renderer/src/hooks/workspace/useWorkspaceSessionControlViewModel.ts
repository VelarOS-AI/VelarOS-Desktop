import { useMemo } from 'react'

import { isProjectWorkspaceRootSource } from '@velaros/core/constants/workspaceSpaces'

import {
  getBrowserWorkspaceLabel,
  getWorkspaceRootDisplayName,
  normalizeBrowserWorkspaceUrls,
  sortWorkspaceRoots,
  type WorkspaceSessionControlProps,
  type WorkspaceSessionFlyoutWorkspaceState,
} from '@components/business/workspace/workspaceSessionControl.shared'
import { useSessionWorkspace } from '@hooks/workspace/useSessionWorkspace'
import { useWorkspaceSessionRootSwitcher } from '@hooks/workspace/useWorkspaceSessionRootSwitcher'
import { useI18n } from '@/i18n'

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
  pickProjectDirectory: () => Promise<Nullable<string>>
  pickAndAddRoot: () => Promise<Nullable<string>>
  enterBrowserSite: (url: string) => Promise<void>
  setSystemWorkspaceActive: () => Promise<void>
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
    pickProjectDirectory,
    pickAndAddRoot,
    setActiveRoot,
    setSystemWorkspaceActive,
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
  const isSystemWorkspaceActive = !browserSiteContext && !activeRootEntry
  const activeRootLabel = browserSiteContext
    ? getBrowserWorkspaceLabel(browserSiteContext.url)
    : activeRootEntry
      ? getWorkspaceRootDisplayName(activeRootEntry)
      : t('workspace.systemRoot')
  const flyoutWorkspace = useMemo<WorkspaceSessionFlyoutWorkspaceState>(
    () => ({
      activeRootEntry,
      activeBrowserSiteContext: browserSiteContext,
      isSystemWorkspaceActive,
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
      isSystemWorkspaceActive,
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
    pickProjectDirectory,
    pickAndAddRoot,
    enterBrowserSite,
    setSystemWorkspaceActive,
    selectWorkspaceRootAndLeaveBrowserSite,
  }
}
