import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import type { WorkspaceSessionFlyoutWorkspaceState } from '@components/business/workspace/workspaceSessionControl.shared'
import {
  getBrowserWorkspaceLabel,
  getWorkspaceRootDisplayName,
} from '@components/business/workspace/workspaceSessionControl.shared'
import { areBrowserSiteUrlsEquivalent } from '@utils/browser/browserAddress.utils'

export type ChatSpaceSwitcherMenuActionKind =
  | 'system'
  | 'project-root'
  | 'browser-start'
  | 'browser-site'
  | 'add-project'

export interface ChatSpaceSwitcherItem {
  space: WorkspaceSpaceKind
  label: string
  detail: string
  active: boolean
  disabled: boolean
  targetPath?: string
  targetUrl?: string
}

export interface ChatSpaceSwitcherMenuAction {
  kind: ChatSpaceSwitcherMenuActionKind
  space: WorkspaceSpaceKind
  label: string
  detail: string
  active: boolean
  disabled: boolean
  targetPath?: string
  targetUrl?: string
}

export interface ChatSpaceSwitcherSessionContext {
  id: string
  kind: 'chat' | 'dev'
  /**
   * 会话最初进入的项目（持久化记录）。模型 A（§12.6 修正）下不再驱动 active/切换判断 ——
   * 那些由真实 activeRoot 决定。仅用于无 activeRoot 时的项目段标签 fallback。
   */
  projectRef: Nullable<string>
  updatedAt?: number
}

interface ResolveChatSpaceSwitcherItemsInput {
  currentSession?: LooseOptional<ChatSpaceSwitcherSessionContext>
  workspace: Pick<
    WorkspaceSessionFlyoutWorkspaceState,
    | 'activeBrowserSiteContext'
    | 'activeRootEntry'
    | 'browserSiteUrls'
    | 'isBrowserStartPageActive'
    | 'isMutating'
    | 'isSystemWorkspaceActive'
    | 'workspaceRoots'
  >
  t: (
    key:
      | 'workspace.systemRoot'
      | 'workspace.projectRoot'
      | 'workspace.browserSite'
      | 'workspace.add'
  ) => string
}

function normalizeProjectRef(projectRef: LooseOptional<string>): Nullable<string> {
  const normalized = projectRef?.trim()
  return normalized ? normalized : null
}

export function resolveChatSpaceSwitcherItems({
  currentSession,
  t,
  workspace,
}: ResolveChatSpaceSwitcherItemsInput): ChatSpaceSwitcherItem[] {
  const activeBrowserUrl = toNullable(workspace.activeBrowserSiteContext?.url)
  const isBrowserStartPageActive = !!workspace.isBrowserStartPageActive && !activeBrowserUrl
  const isBrowserWorkspaceActive = !!activeBrowserUrl || isBrowserStartPageActive
  const currentProjectRef = normalizeProjectRef(currentSession?.projectRef)
  const boundProjectRoot = currentProjectRef
    ? toNullable(workspace.workspaceRoots.find((root) => root.path === currentProjectRef))
    : null
  // 模型 A（§12.6 修正）：active 由真实 activeRoot 驱动，不再用 projectRef 绑定判断，
  // 否则会话内切到另一个 root 后 UI 仍标在旧项目。
  const activeProjectRoot = !isBrowserWorkspaceActive ? workspace.activeRootEntry : null
  const projectRoot =
    activeProjectRoot ??
    boundProjectRoot ??
    toNullable(workspace.workspaceRoots.find((root) => root.source === 'project'))
  const browserUrl = activeBrowserUrl ?? toNullable(workspace.browserSiteUrls[0])
  const projectLabel = projectRoot
    ? getWorkspaceRootDisplayName(projectRoot)
    : t('workspace.projectRoot')
  const browserLabel = browserUrl
    ? getBrowserWorkspaceLabel(browserUrl)
    : t('workspace.browserSite')

  return [
    {
      space: WorkspaceSpaceKind.System,
      label: t('workspace.systemRoot'),
      detail: t('workspace.systemRoot'),
      active: workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive,
      disabled: workspace.isMutating || (workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive),
    },
    {
      space: WorkspaceSpaceKind.Project,
      label: projectLabel,
      detail: t('workspace.projectRoot'),
      active: !!activeProjectRoot,
      disabled: workspace.isMutating || !projectRoot || !!activeProjectRoot,
      targetPath: projectRoot?.path,
    },
    {
      space: WorkspaceSpaceKind.Browser,
      label: browserLabel,
      detail: t('workspace.browserSite'),
      active: isBrowserWorkspaceActive,
      disabled: workspace.isMutating || isBrowserWorkspaceActive,
      targetUrl: toOptional(browserUrl),
    },
  ]
}

export function resolveChatSpaceSwitcherMenuActions({
  t,
  workspace,
}: ResolveChatSpaceSwitcherItemsInput): ChatSpaceSwitcherMenuAction[] {
  const activeBrowserUrl = toNullable(workspace.activeBrowserSiteContext?.url)
  const isBrowserStartPageActive = !!workspace.isBrowserStartPageActive && !activeBrowserUrl
  const isBrowserWorkspaceActive = !!activeBrowserUrl || isBrowserStartPageActive
  const projectRoots = workspace.workspaceRoots.filter((root) => root.source === 'project')
  const actions: ChatSpaceSwitcherMenuAction[] = [
    {
      kind: 'system',
      space: WorkspaceSpaceKind.System,
      label: t('workspace.systemRoot'),
      detail: t('workspace.systemRoot'),
      active: workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive,
      disabled: workspace.isMutating || (workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive),
    },
  ]

  projectRoots.forEach((root) => {
    // 模型 A（§12.6 修正）：active 由真实 activeRoot 驱动；选中即在当前会话内切 activeRoot。
    const active = !activeBrowserUrl && root.active
    actions.push({
      kind: 'project-root',
      space: WorkspaceSpaceKind.Project,
      label: getWorkspaceRootDisplayName(root),
      detail: t('workspace.projectRoot'),
      active,
      disabled: workspace.isMutating || active,
      targetPath: root.path,
    })
  })

  if (workspace.browserSiteUrls.isEmpty) {
    actions.push({
      kind: 'browser-start',
      space: WorkspaceSpaceKind.Browser,
      label: t('workspace.browserSite'),
      detail: t('workspace.browserSite'),
      active: isBrowserStartPageActive,
      disabled: workspace.isMutating || isBrowserStartPageActive,
    })
  }

  workspace.browserSiteUrls.forEach((url) => {
    const active = areBrowserSiteUrlsEquivalent(activeBrowserUrl, url)
    actions.push({
      kind: 'browser-site',
      space: WorkspaceSpaceKind.Browser,
      label: getBrowserWorkspaceLabel(url),
      detail: t('workspace.browserSite'),
      active,
      disabled: workspace.isMutating || active,
      targetUrl: url,
    })
  })

  actions.push({
    kind: 'add-project',
    space: WorkspaceSpaceKind.Project,
    label: t('workspace.add'),
    detail: t('workspace.projectRoot'),
    active: false,
    disabled: workspace.isMutating,
  })

  return actions
}
