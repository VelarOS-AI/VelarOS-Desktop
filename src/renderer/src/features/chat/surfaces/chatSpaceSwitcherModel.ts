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

export interface ChatSpaceSwitcherWorkspaceContextSummary {
  id: string
  space: WorkspaceSpaceKind
  title: string
  rootPath: Nullable<string>
  browserSiteUrl: Nullable<string>
}

export interface ChatSpaceSwitcherItem {
  space: WorkspaceSpaceKind
  label: string
  detail: string
  active: boolean
  disabled: boolean
  targetPath?: string
  targetUrl?: string
  targetContextId?: string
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
  targetContextId?: string
}

export interface ChatSpaceSwitcherSessionContext {
  id: string
  kind: 'chat' | 'dev'
  /** active workspace context 的 space——系统/项目/浏览器判断的唯一真值。 */
  space: WorkspaceSpaceKind
  /**
   * 会话最初进入的项目（持久化记录）。模型 A（§12.6 修正）下不再驱动 active/切换判断 ——
   * 那些由真实 activeRoot 决定。仅用于无 activeRoot 时的项目段标签 fallback。
   */
  projectRef: Nullable<string>
  activeWorkspaceContextId?: LooseOptional<string>
  workspaceContexts?: ChatSpaceSwitcherWorkspaceContextSummary[]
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

function getActiveWorkspaceContext(
  currentSession?: LooseOptional<ChatSpaceSwitcherSessionContext>
): Nullable<ChatSpaceSwitcherWorkspaceContextSummary> {
  const activeContextId = currentSession?.activeWorkspaceContextId?.trim()
  if (!activeContextId) return null

  return toNullable(
    currentSession?.workspaceContexts?.find((context) => context.id === activeContextId)
  )
}

function listBrowserWorkspaceContexts(
  currentSession?: LooseOptional<ChatSpaceSwitcherSessionContext>
): ChatSpaceSwitcherWorkspaceContextSummary[] {
  return (
    currentSession?.workspaceContexts?.filter(
      (context) => context.space === WorkspaceSpaceKind.Browser
    ) ?? []
  )
}

function pushBrowserSiteAction(
  actions: ChatSpaceSwitcherMenuAction[],
  input: {
    activeBrowserUrl: Nullable<string>
    activeWorkspaceContextId: Nullable<string>
    context?: LooseOptional<ChatSpaceSwitcherWorkspaceContextSummary>
    t: ResolveChatSpaceSwitcherItemsInput['t']
    url: string
  }
): void {
  const active = input.context?.id
    ? input.context.id === input.activeWorkspaceContextId
    : areBrowserSiteUrlsEquivalent(input.activeBrowserUrl, input.url)

  actions.push({
    kind: 'browser-site',
    space: WorkspaceSpaceKind.Browser,
    label: getBrowserWorkspaceLabel(input.url),
    detail: input.t('workspace.browserSite'),
    active,
    disabled: active,
    targetUrl: input.url,
    targetContextId: input.context?.id,
  })
}

export function resolveChatSpaceSwitcherItems({
  currentSession,
  t,
  workspace,
}: ResolveChatSpaceSwitcherItemsInput): ChatSpaceSwitcherItem[] {
  const activeBrowserUrl = toNullable(workspace.activeBrowserSiteContext?.url)
  const isBrowserStartPageActive = !!workspace.isBrowserStartPageActive && !activeBrowserUrl
  const activeWorkspaceContext = getActiveWorkspaceContext(currentSession)
  const activeBrowserWorkspaceContext =
    activeWorkspaceContext?.space === WorkspaceSpaceKind.Browser
      ? activeWorkspaceContext
      : null
  const isBrowserWorkspaceActive =
    !!activeBrowserWorkspaceContext || !!activeBrowserUrl || isBrowserStartPageActive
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
  const browserUrl =
    activeBrowserWorkspaceContext?.browserSiteUrl ??
    activeBrowserUrl ??
    toNullable(workspace.browserSiteUrls[0])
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
      disabled: workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive,
    },
    {
      space: WorkspaceSpaceKind.Project,
      label: projectLabel,
      detail: t('workspace.projectRoot'),
      active: !!activeProjectRoot,
      disabled: !projectRoot || !!activeProjectRoot,
      targetPath: projectRoot?.path,
    },
    {
      space: WorkspaceSpaceKind.Browser,
      label: browserLabel,
      detail: t('workspace.browserSite'),
      active: isBrowserWorkspaceActive,
      disabled: isBrowserWorkspaceActive,
      targetUrl: toOptional(browserUrl),
      targetContextId: toOptional(activeBrowserWorkspaceContext?.id),
    },
  ]
}

export function resolveChatSpaceSwitcherMenuActions({
  currentSession,
  t,
  workspace,
}: ResolveChatSpaceSwitcherItemsInput): ChatSpaceSwitcherMenuAction[] {
  const activeBrowserUrl = toNullable(workspace.activeBrowserSiteContext?.url)
  const isBrowserStartPageActive = !!workspace.isBrowserStartPageActive && !activeBrowserUrl
  const activeWorkspaceContext = getActiveWorkspaceContext(currentSession)
  const activeWorkspaceContextId = toNullable(currentSession?.activeWorkspaceContextId)
  const activeBrowserWorkspaceContext =
    activeWorkspaceContext?.space === WorkspaceSpaceKind.Browser
      ? activeWorkspaceContext
      : null
  const isBrowserWorkspaceActive =
    !!activeBrowserWorkspaceContext || !!activeBrowserUrl || isBrowserStartPageActive
  const projectRoots = workspace.workspaceRoots.filter((root) => root.source === 'project')
  const actions: ChatSpaceSwitcherMenuAction[] = [
    {
      kind: 'system',
      space: WorkspaceSpaceKind.System,
      label: t('workspace.systemRoot'),
      detail: t('workspace.systemRoot'),
      active: workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive,
      disabled: workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive,
    },
  ]

  projectRoots.forEach((root) => {
    // 模型 A（§12.6 修正）：active 由真实 activeRoot 驱动；选中即在当前会话内切 activeRoot。
    const active = !isBrowserWorkspaceActive && root.active
    actions.push({
      kind: 'project-root',
      space: WorkspaceSpaceKind.Project,
      label: getWorkspaceRootDisplayName(root),
      detail: t('workspace.projectRoot'),
      active,
      disabled: active,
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
      disabled: isBrowserStartPageActive,
    })
  }

  const seenBrowserSiteKeys = new Set<string>()
  listBrowserWorkspaceContexts(currentSession).forEach((context) => {
    if (!context.browserSiteUrl) return
    const key = context.browserSiteUrl.trim()
    if (!key || seenBrowserSiteKeys.has(key)) return

    seenBrowserSiteKeys.add(key)
    pushBrowserSiteAction(actions, {
      activeBrowserUrl,
      activeWorkspaceContextId,
      context,
      t,
      url: context.browserSiteUrl,
    })
  })

  workspace.browserSiteUrls.forEach((url) => {
    const key = url.trim()
    if (!key || seenBrowserSiteKeys.has(key)) return

    seenBrowserSiteKeys.add(key)
    pushBrowserSiteAction(actions, {
      activeBrowserUrl,
      activeWorkspaceContextId,
      t,
      url,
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
