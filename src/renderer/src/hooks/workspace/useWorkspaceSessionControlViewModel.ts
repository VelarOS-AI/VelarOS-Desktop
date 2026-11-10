import { toNullable } from '@velaros-ai/velaros/core'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  sortProjectRoots,
  type WorkspaceSessionMenuState,
} from '@/components/business/workspace/workspaceSessionControl.shared'
import { isUnboundSpace } from '@/components/business/workspace/workspaceSpaceDescriptors'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { useI18n } from '@/i18n/core/I18nContext'
import { normalizeBrowserWorkspaceUrls } from '@/utils/workspace/browserAddress.utils'

interface UseWorkspaceSessionControlViewModelOptions {
  sessionId: string
  refreshKey?: number
  activeWorkspaceSpace: WorkspaceSpaceKind
}

interface UseWorkspaceSessionControlViewModelResult {
  t: ReturnType<typeof useI18n>['t']
  workspace: WorkspaceSessionMenuState
}

export function useWorkspaceSessionControlViewModel({
  sessionId,
  refreshKey,
  activeWorkspaceSpace,
}: UseWorkspaceSessionControlViewModelOptions): UseWorkspaceSessionControlViewModelResult {
  const { t } = useI18n()
  const { overview, persistedWorkspace, isMutating } = useSessionWorkspace(sessionId, refreshKey)
  const projectRoots = sortProjectRoots(overview?.projectRoots ?? [])
  const browserSiteContext = toNullable(overview?.browserSiteContext)
  const browserSiteUrls = normalizeBrowserWorkspaceUrls([
    browserSiteContext?.url,
    ...persistedWorkspace.browserSiteUrls,
  ])

  const activeRootEntry = toNullable(projectRoots.find((root) => root.active))
  const isSystemWorkspaceActive = isUnboundSpace(activeWorkspaceSpace)
  const workspace: WorkspaceSessionMenuState = {
    activeRootEntry,
    activeBrowserSiteContext: browserSiteContext,
    isSystemWorkspaceActive,
    browserSiteUrls,
    isMutating,
    projectRoots,
  }

  return {
    t,
    workspace,
  }
}
