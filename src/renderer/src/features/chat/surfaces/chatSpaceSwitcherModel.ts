import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import type { WorkspaceSessionFlyoutWorkspaceState } from '@components/business/workspace/workspaceSessionControl.shared'
import {
  getBrowserWorkspaceLabel,
  getWorkspaceLabel,
} from '@components/business/workspace/workspaceSessionControl.shared'
import { getWorkspaceSpaceDescriptor } from '@components/business/workspace/workspaceSpaceDescriptors'
import { areBrowserSiteUrlsEquivalent } from '@utils/browser/browserAddress.utils'
import type { MessageKey } from '@/i18n'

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
  activeMemberSessionId?: LooseOptional<string>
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
  t: (key: MessageKey) => string
}

function spaceLabelKey(kind: WorkspaceSpaceKind): MessageKey {
  return getWorkspaceSpaceDescriptor(kind).labelKey
}

function spaceHintKey(kind: WorkspaceSpaceKind): MessageKey {
  return getWorkspaceSpaceDescriptor(kind).hintKey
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

function getWorkspaceContextLabel(
  context: ChatSpaceSwitcherWorkspaceContextSummary,
  fallback: string
): string {
  return context.title.trim() || fallback
}

function pushBrowserSiteAction(
  actions: ChatSpaceSwitcherMenuAction[],
  input: {
    activeBrowserUrl: Nullable<string>
    activeMemberSessionId: Nullable<string>
    context?: LooseOptional<ChatSpaceSwitcherWorkspaceContextSummary>
    t: ResolveChatSpaceSwitcherItemsInput['t']
    url: string
  }
): void {
  const active = input.context?.id
    ? input.context.id === input.activeMemberSessionId
    : areBrowserSiteUrlsEquivalent(input.activeBrowserUrl, input.url)
  const url = input.url.trim()

  actions.push({
    kind: 'browser-site',
    space: WorkspaceSpaceKind.Browser,
    // 与侧边栏共用 member.title；只有历史数据无标题时才从 URL / 起始页回落。
    label: input.context
      ? getWorkspaceContextLabel(
          input.context,
          url ? getBrowserWorkspaceLabel(url) : input.t('browser.startPage')
        )
      : url
        ? getBrowserWorkspaceLabel(url)
        : input.t('browser.startPage'),
    detail: input.t(spaceHintKey(WorkspaceSpaceKind.Browser)),
    active,
    disabled: active,
    targetUrl: url || undefined,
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
  // 顶部段标题固定为分类名（日常任务/项目开发/网页办公），不随活跃成员变化；
  // 具体工作区的名称在各自下拉里逐项展示。detail 为分类定位说明，用于悬浮提示。
  const projectLabel = t(spaceLabelKey(WorkspaceSpaceKind.Project))
  const browserLabel = t(spaceLabelKey(WorkspaceSpaceKind.Browser))

  return [
    {
      space: WorkspaceSpaceKind.System,
      label: t(spaceLabelKey(WorkspaceSpaceKind.System)),
      detail: t(spaceHintKey(WorkspaceSpaceKind.System)),
      active: workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive,
      disabled: workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive,
    },
    {
      space: WorkspaceSpaceKind.Project,
      label: projectLabel,
      detail: t(spaceHintKey(WorkspaceSpaceKind.Project)),
      active: !!activeProjectContext,
      disabled: !hasProjectTarget || !!activeProjectContext,
      targetPath: toOptional(projectRootPath),
    },
    {
      space: WorkspaceSpaceKind.Browser,
      label: browserLabel,
      detail: t(spaceHintKey(WorkspaceSpaceKind.Browser)),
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
  const activeMemberSessionId = toNullable(currentSession?.id)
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
      label: t(spaceLabelKey(WorkspaceSpaceKind.System)),
      detail: t(spaceHintKey(WorkspaceSpaceKind.System)),
      active: workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive,
      disabled: workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive,
    })
  } else {
    systemContexts.forEach((context) => {
      const active = context.id === activeMemberSessionId && !isBrowserWorkspaceActive
      actions.push({
        kind: 'system',
        space: WorkspaceSpaceKind.System,
        label: getWorkspaceContextLabel(
          context,
          t(spaceLabelKey(WorkspaceSpaceKind.System))
        ),
        detail: t(spaceHintKey(WorkspaceSpaceKind.System)),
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
    detail: t('workspace.add'),
    active: false,
    disabled: workspace.isMutating,
  })

  // Folder+Session 模型：每个项目成员会话 = 一个项目工作区；选中即切到该成员会话。
  listProjectWorkspaceContexts(currentSession).forEach((context) => {
    const active = context.id === activeMemberSessionId && !isBrowserWorkspaceActive
    actions.push({
      kind: 'project-root',
      space: WorkspaceSpaceKind.Project,
      label: getWorkspaceContextLabel(
        context,
        context.rootPath
          ? getWorkspaceLabel(context.rootPath)
          : t(spaceLabelKey(WorkspaceSpaceKind.Project))
      ),
      detail: t(spaceHintKey(WorkspaceSpaceKind.Project)),
      active,
      disabled: active,
      targetPath: toOptional(context.rootPath),
      targetContextId: context.id,
    })
  })

  const browserContexts = listBrowserWorkspaceContexts(currentSession)
  if (browserContexts.isEmpty) {
    actions.push({
      kind: 'browser-start',
      space: WorkspaceSpaceKind.Browser,
      label: t(spaceLabelKey(WorkspaceSpaceKind.Browser)),
      detail: t(spaceHintKey(WorkspaceSpaceKind.Browser)),
      active: isBrowserStartPageActive,
      disabled: isBrowserStartPageActive,
    })
  }

  // 一个会话一个浏览器工作区：下拉只列「浏览器成员会话」（每个成员 = 一个浏览器工作区，URL=当前页），
  // 不再按历史 browserSiteUrls 一个网址列一项（那会出现同 host 不同 URL 的重复项）。
  const seenBrowserSiteKeys = new Set<string>()
  browserContexts.forEach((context) => {
    if (seenBrowserSiteKeys.has(context.id)) return
    seenBrowserSiteKeys.add(context.id)
    pushBrowserSiteAction(actions, {
      activeBrowserUrl,
      activeMemberSessionId,
      context,
      t,
      url: context.browserSiteUrl ?? '',
    })
  })

  actions.push({
    kind: 'add-browser',
    space: WorkspaceSpaceKind.Browser,
    label: t('workspace.add'),
    detail: t('workspace.add'),
    active: false,
    disabled: workspace.isMutating,
  })

  actions.push({
    kind: 'add-project',
    space: WorkspaceSpaceKind.Project,
    label: t('workspace.add'),
    detail: t('workspace.add'),
    active: false,
    disabled: workspace.isMutating,
  })

  return actions
}
