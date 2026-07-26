import { useMemo } from 'react'
import { isEmpty, isPresent, toNullable } from '@velaros-ai/core'
import { isProjectWorkspaceRootSource } from '@velaros-ai/workspace/contracts'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  getBrowserWorkspaceLabel,
  getWorkspaceRootDisplayName,
  normalizeBrowserWorkspaceUrls,
  sortWorkspaceRoots,
  type WorkspaceSessionControlProps,
  type WorkspaceSessionFlyoutWorkspaceState,
} from '@components/business/workspace/workspaceSessionControl.shared'
import { isUnboundSpace } from '@components/business/workspace/workspaceSpaceDescriptors'
import { useSessionWorkspace } from '@hooks/workspace/useSessionWorkspace'
import { useWorkspaceSessionRootSwitcher } from '@hooks/workspace/useWorkspaceSessionRootSwitcher'
import { useI18n } from '@/i18n'

export interface UseWorkspaceSessionControlViewModelOptions {
  sessionId: string
  refreshKey?: number
  mode?: WorkspaceSessionControlProps['mode']
  readOnly?: boolean
  /**
   * 当前 active workspace context 的 space——系统工作区的唯一真值来源。
   * 传入时按 space===System 判断；省略时回退到后端 overview 的「无 root」推断
   * （迁移后二者等价：无 root ⟺ System）。
   */
  activeWorkspaceSpace?: WorkspaceSpaceKind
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
  activeWorkspaceSpace,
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
  const isSystemWorkspaceActive = isPresent(activeWorkspaceSpace)
    ? isUnboundSpace(activeWorkspaceSpace)
    : !browserSiteContext && !activeRootEntry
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
    isEmpty(projectWorkspaceRoots) &&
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
