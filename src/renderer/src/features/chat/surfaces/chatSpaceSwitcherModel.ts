import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import type { WorkspaceSessionFlyoutWorkspaceState } from '@components/business/workspace/workspaceSessionControl.shared'
import {
  getBrowserWorkspaceLabel,
  getWorkspaceLabel,
} from '@components/business/workspace/workspaceSessionControl.shared'
import { areBrowserSiteUrlsEquivalent } from '@utils/browser/browserAddress.utils'

export type ChatSpaceSwitcherMenuActionKind =
  | 'system'
  | 'project-root'
  | 'browser-start'
  | 'browser-site'
  | 'add-system'
  | 'add-project'
  | 'add-browser'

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
  const activeContextId = currentSession?.id?.trim()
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

function listProjectWorkspaceContexts(
  currentSession?: LooseOptional<ChatSpaceSwitcherSessionContext>
): ChatSpaceSwitcherWorkspaceContextSummary[] {
  return (
    currentSession?.workspaceContexts?.filter(
      (context) => context.space === WorkspaceSpaceKind.Project
    ) ?? []
  )
}

function listSystemWorkspaceContexts(
  currentSession?: LooseOptional<ChatSpaceSwitcherSessionContext>
): ChatSpaceSwitcherWorkspaceContextSummary[] {
  return (
    currentSession?.workspaceContexts?.filter(
      (context) => context.space === WorkspaceSpaceKind.System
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
  // Folder+Session 模型：active 由活跃成员决定；项目段在存在任意项目成员时即可见可切。
  const activeProjectRoot = !isBrowserWorkspaceActive ? workspace.activeRootEntry : null
  const activeProjectContext =
    activeWorkspaceContext?.space === WorkspaceSpaceKind.Project ? activeWorkspaceContext : null
  const firstProjectContext = toNullable(listProjectWorkspaceContexts(currentSession)[0])
  const projectRootPath =
    toNullable(activeProjectContext?.rootPath) ??
    activeProjectRoot?.path ??
    boundProjectRoot?.path ??
    toNullable(firstProjectContext?.rootPath) ??
    toNullable(workspace.workspaceRoots.find((root) => root.source === 'project'))?.path
  const hasProjectTarget = !!projectRootPath
  const browserUrl =
    activeBrowserWorkspaceContext?.browserSiteUrl ??
    activeBrowserUrl ??
    toNullable(workspace.browserSiteUrls[0])
  const projectLabel = projectRootPath
    ? getWorkspaceLabel(projectRootPath)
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
      active: !!activeProjectContext,
      disabled: !hasProjectTarget || !!activeProjectContext,
      targetPath: toOptional(projectRootPath),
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
  const activeWorkspaceContextId = toNullable(currentSession?.id)
  const activeBrowserWorkspaceContext =
    activeWorkspaceContext?.space === WorkspaceSpaceKind.Browser
      ? activeWorkspaceContext
      : null
  const isBrowserWorkspaceActive =
    !!activeBrowserWorkspaceContext || !!activeBrowserUrl || isBrowserStartPageActive
  const actions: ChatSpaceSwitcherMenuAction[] = []

  // 系统工作区：每个系统成员一行（可多个），选中即切到该成员；末尾「+」新增一个系统工作区。
  const systemContexts = listSystemWorkspaceContexts(currentSession)
  if (systemContexts.isEmpty) {
    actions.push({
      kind: 'system',
      space: WorkspaceSpaceKind.System,
      label: t('workspace.systemRoot'),
      detail: t('workspace.systemRoot'),
      active: workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive,
      disabled: workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive,
    })
  } else {
    systemContexts.forEach((context, index) => {
      const active = context.id === activeWorkspaceContextId && !isBrowserWorkspaceActive
      actions.push({
        kind: 'system',
        space: WorkspaceSpaceKind.System,
        label:
          systemContexts.length > 1
            ? `${t('workspace.systemRoot')} ${index + 1}`
            : t('workspace.systemRoot'),
        detail: t('workspace.systemRoot'),
        active,
        disabled: active,
        targetContextId: context.id,
      })
    })
  }
  actions.push({
    kind: 'add-system',
    space: WorkspaceSpaceKind.System,
    label: t('workspace.add'),
    detail: t('workspace.systemRoot'),
    active: false,
    disabled: workspace.isMutating,
  })

  // Folder+Session 模型：每个项目成员会话 = 一个项目工作区；选中即切到该成员会话。
  listProjectWorkspaceContexts(currentSession).forEach((context) => {
    const active = context.id === activeWorkspaceContextId && !isBrowserWorkspaceActive
    actions.push({
      kind: 'project-root',
      space: WorkspaceSpaceKind.Project,
      label: context.rootPath ? getWorkspaceLabel(context.rootPath) : t('workspace.projectRoot'),
      detail: t('workspace.projectRoot'),
      active,
      disabled: active,
      targetPath: toOptional(context.rootPath),
      targetContextId: context.id,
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
    kind: 'add-browser',
    space: WorkspaceSpaceKind.Browser,
    label: t('workspace.add'),
    detail: t('workspace.browserSite'),
    active: false,
    disabled: workspace.isMutating,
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
