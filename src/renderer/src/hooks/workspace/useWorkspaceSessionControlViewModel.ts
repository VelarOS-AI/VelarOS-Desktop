import { isEmpty, toNullable } from '@velaros-ai/velaros/core'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  getBrowserWorkspaceLabel,
  getWorkspaceRootDisplayName,
  normalizeBrowserWorkspaceUrls,
  sortProjectRoots,
  type WorkspaceSessionControlProps,
  type WorkspaceSessionFlyoutWorkspaceState,
} from '@/components/business/workspace/workspaceSessionControl.shared'
import {
  getWorkspaceSpaceDescriptor,
  isUnboundSpace,
} from '@/components/business/workspace/workspaceSpaceDescriptors'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { useWorkspaceSessionRootSwitcher } from '@/hooks/workspace/useWorkspaceSessionRootSwitcher'
import { useI18n } from '@/i18n/core/I18nContext'

interface UseWorkspaceSessionControlViewModelOptions {
  sessionId: string
  refreshKey?: number
  mode?: WorkspaceSessionControlProps['mode']
  readOnly?: boolean
  activeWorkspaceSpace: WorkspaceSpaceKind
}

interface UseWorkspaceSessionControlViewModelResult {
  t: ReturnType<typeof useI18n>['t']
  isLoading: boolean
  isMutating: boolean
  flyoutWorkspace: WorkspaceSessionFlyoutWorkspaceState
  shouldRenderAddOnly: boolean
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
  activeWorkspaceSpace,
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
    setSystemWorkspaceActive,
    enterBrowserSite,
    leaveBrowserSite,
  } = useSessionWorkspace(sessionId, refreshKey)
  const projectRoots = sortProjectRoots(overview?.projectRoots ?? [])
  const browserSiteContext = toNullable(overview?.browserSiteContext)
  const browserSiteUrls = normalizeBrowserWorkspaceUrls([
    browserSiteContext?.url,
    ...persistedWorkspace.browserSiteUrls,
  ])

  const activeRootEntry = toNullable(projectRoots.find((root) => root.active))
  const isSystemWorkspaceActive = isUnboundSpace(activeWorkspaceSpace)
  const activeRootLabel = browserSiteContext
    ? getBrowserWorkspaceLabel(browserSiteContext.url)
    : activeRootEntry
      ? getWorkspaceRootDisplayName(activeRootEntry)
      : t(getWorkspaceSpaceDescriptor(activeWorkspaceSpace).labelKey)
  const flyoutWorkspace: WorkspaceSessionFlyoutWorkspaceState = {
    activeRootEntry,
    activeBrowserSiteContext: browserSiteContext,
    isSystemWorkspaceActive,
    activeRootLabel,
    browserSiteUrls,
    error,
    isMutating,
    projectRoots,
  }

  const { selectWorkspaceRootAndLeaveBrowserSite } = useWorkspaceSessionRootSwitcher({
    sessionId,
    browserSiteContext,
    activeRootPath: activeRootEntry?.path,
    leaveBrowserSite,
    setActiveRoot,
  })

  const shouldRenderAddOnly =
    !readOnly &&
    mode === 'add-only' &&
    isEmpty(projectRoots) &&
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
    setSystemWorkspaceActive,
    selectWorkspaceRootAndLeaveBrowserSite,
  }
}
