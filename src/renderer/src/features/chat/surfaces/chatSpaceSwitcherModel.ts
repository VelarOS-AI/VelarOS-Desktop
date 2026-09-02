// 域：空间切换器的**纯投影模型**（当前 folder 有哪些空间/工作区、各自什么状态）。两个出口：
//  - `resolveChatSpaceSwitcherItems` —— 顶部**分类段**（仅当前可新建空间），标题是分类名，不随成员变；
//  - `resolveChatSpaceSwitcherMenuActions` —— 各段下拉里的**逐成员条目** + 末尾唯一的「添加工作区」。
//
// ## 判据（改这些会破什么）
//  - **`active` 一律由「活跃成员会话」决定，不由持久化的 projectRef 决定**（Folder+Session 模型 §12.6 修正）：
//    `currentSession.id` 就是当前活跃成员 id，拿它和各成员 id 比。`projectRef` 只剩一个用途——
//    没有任何活跃根时给项目段一个标签回落。把它拿回来参与 active 判断会让"切走了但段还亮着"复发。
//  - **`disabled === active`**：已经在这个工作区就不该再点一次（点了会重跑一次进入流程）。
//    这不是样式选择，是防重入。
//  - **空分类不列占位项**：某类一个成员都没有时下拉里只有「添加」，不再列一个"空的分类入口"——
//    重复入口是历史 bug 的来源（同 host 不同 URL 列出多条浏览器项）。
//  - **浏览器条目按成员 id 去重，不按 URL**：一个浏览器成员 = 一个工作区，URL 只是它当前停的页。
import { areBrowserSiteUrlsEquivalent } from '@mods/browser/renderer/utils/browser/browserAddress.utils'
import { toNullable, toOptional } from '@velaros-ai/core'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type { WorkspaceSessionFlyoutWorkspaceState } from '@components/business/workspace/workspaceSessionControl.shared'
import {
  getBrowserWorkspaceLabel,
  getWorkspaceLabel,
} from '@components/business/workspace/workspaceSessionControl.shared'
import {
  getWorkspaceSpaceDescriptor,
  hasWorkspaceSpaceToolScope,
  isRootBoundSpace,
  isSiteBoundSpace,
  isUnboundSpace,
} from '@components/business/workspace/workspaceSpaceDescriptors'
import type { MessageKey } from '@/i18n'

type ChatSpaceSwitcherMenuActionKind =
  | 'system'
  | 'project-root'
  | 'browser-site'
  | 'add-system'
  | 'add-project'
  | 'add-browser'
  | 'add-engine'

interface ChatSpaceSwitcherWorkspaceContextSummary {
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
  kind: 'chat'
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
    | 'projectRoots'
  >
  t: (key: MessageKey) => string
  /** 此刻真正可新建的完整空间集（含 default 与 gated）。 */
  enterableSpaces: readonly WorkspaceSpaceKind[]
}

const BaseWorkspaceSpaceKinds = new Set<WorkspaceSpaceKind>([
  WorkspaceSpaceKind.System,
  WorkspaceSpaceKind.Project,
  WorkspaceSpaceKind.Browser,
])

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
    currentSession?.workspaceContexts?.filter((context) => isSiteBoundSpace(context.space)) ?? []
  )
}

function listProjectWorkspaceContexts(
  currentSession?: LooseOptional<ChatSpaceSwitcherSessionContext>
): ChatSpaceSwitcherWorkspaceContextSummary[] {
  return (
    currentSession?.workspaceContexts?.filter(
      (context) => getWorkspaceSpaceDescriptor(context.space).toolScope === 'project'
    ) ?? []
  )
}

function listWorkspaceContextsForSpace(
  currentSession: LooseOptional<ChatSpaceSwitcherSessionContext>,
  space: WorkspaceSpaceKind
): ChatSpaceSwitcherWorkspaceContextSummary[] {
  return currentSession?.workspaceContexts?.filter((context) => context.space === space) ?? []
}

function listSystemWorkspaceContexts(
  currentSession?: LooseOptional<ChatSpaceSwitcherSessionContext>
): ChatSpaceSwitcherWorkspaceContextSummary[] {
  return currentSession?.workspaceContexts?.filter((context) => isUnboundSpace(context.space)) ?? []
}

/** 可新建集合之外，已存在的成员也必须继续可见，避免停用插件后历史会话从界面消失。 */
function listVisibleSpaceKinds(
  currentSession: LooseOptional<ChatSpaceSwitcherSessionContext>,
  enterableSpaces: readonly WorkspaceSpaceKind[]
): WorkspaceSpaceKind[] {
  const spaces = new Set(enterableSpaces)
  for (const context of currentSession?.workspaceContexts ?? []) spaces.add(context.space)
  if (currentSession?.space) spaces.add(currentSession.space)
  return [...spaces]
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
  enterableSpaces,
  t,
  workspace,
}: ResolveChatSpaceSwitcherItemsInput): ChatSpaceSwitcherItem[] {
  const visibleSpaces = listVisibleSpaceKinds(currentSession, enterableSpaces)
  const visibleSpaceSet = new Set(visibleSpaces)
  const activeBrowserUrl = toNullable(workspace.activeBrowserSiteContext?.url)
  const isBrowserStartPageActive = !!workspace.isBrowserStartPageActive && !activeBrowserUrl
  const activeWorkspaceContext = getActiveWorkspaceContext(currentSession)
  const activeBrowserWorkspaceContext =
    activeWorkspaceContext && isSiteBoundSpace(activeWorkspaceContext.space)
      ? activeWorkspaceContext
      : null
  const isBrowserWorkspaceActive =
    !!activeBrowserWorkspaceContext || !!activeBrowserUrl || isBrowserStartPageActive
  const currentProjectRef = normalizeProjectRef(currentSession?.projectRef)
  const boundProjectRoot = currentProjectRef
    ? toNullable(workspace.projectRoots.find((root) => root.path === currentProjectRef))
    : null
  // Folder+Session 模型：active 由活跃成员决定；项目段在存在任意项目成员时即可见可切。
  const activeProjectRoot = !isBrowserWorkspaceActive ? workspace.activeRootEntry : null
  const activeProjectContext =
    activeWorkspaceContext && isRootBoundSpace(activeWorkspaceContext.space)
      ? activeWorkspaceContext
      : null
  const firstProjectContext = toNullable(listProjectWorkspaceContexts(currentSession)[0])
  const projectRootPath =
    toNullable(activeProjectContext?.rootPath) ??
    activeProjectRoot?.path ??
    boundProjectRoot?.path ??
    toNullable(firstProjectContext?.rootPath) ??
    toNullable(workspace.projectRoots.find((root) => root.source === 'project'))?.path
  const hasProjectTarget = !!projectRootPath
  const browserUrl =
    activeBrowserWorkspaceContext?.browserSiteUrl ??
    activeBrowserUrl ??
    toNullable(workspace.browserSiteUrls[0])
  // 顶部段标题固定为分类名（日常任务/项目开发/网页办公），不随活跃成员变化；
  // 具体工作区的名称在各自下拉里逐项展示。detail 为分类定位说明，用于悬浮提示。
  const projectLabel = t(spaceLabelKey(WorkspaceSpaceKind.Project))
  const browserLabel = t(spaceLabelKey(WorkspaceSpaceKind.Browser))
  const items: ChatSpaceSwitcherItem[] = [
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
  ].filter((item) => visibleSpaceSet.has(item.space))
  for (const space of visibleSpaces) {
    if (BaseWorkspaceSpaceKinds.has(space)) continue
    if (!isRootBoundSpace(space)) continue
    const contexts = listWorkspaceContextsForSpace(currentSession, space)
    const activeContext = activeWorkspaceContext?.space === space ? activeWorkspaceContext : null
    const firstContext = contexts[0]
    items.push({
      space,
      label: t(spaceLabelKey(space)),
      detail: t(spaceHintKey(space)),
      active: !!activeContext,
      disabled: !!activeContext,
      targetPath:
        toOptional(activeContext?.rootPath) ??
        toOptional(firstContext?.rootPath) ??
        toOptional(workspace.activeRootEntry?.path),
      targetContextId: toOptional(activeContext?.id ?? firstContext?.id),
    })
  }
  return items
}

export function resolveChatSpaceSwitcherMenuActions({
  currentSession,
  enterableSpaces,
  t,
  workspace,
}: ResolveChatSpaceSwitcherItemsInput): ChatSpaceSwitcherMenuAction[] {
  const enterableSpaceSet = new Set(enterableSpaces)
  const visibleSpaces = listVisibleSpaceKinds(currentSession, enterableSpaces)
  const visibleSpaceSet = new Set(visibleSpaces)
  const activeBrowserUrl = toNullable(workspace.activeBrowserSiteContext?.url)
  const isBrowserStartPageActive = !!workspace.isBrowserStartPageActive && !activeBrowserUrl
  const activeWorkspaceContext = getActiveWorkspaceContext(currentSession)
  const activeMemberSessionId = toNullable(currentSession?.id)
  const activeBrowserWorkspaceContext =
    activeWorkspaceContext && isSiteBoundSpace(activeWorkspaceContext.space)
      ? activeWorkspaceContext
      : null
  const isBrowserWorkspaceActive =
    !!activeBrowserWorkspaceContext || !!activeBrowserUrl || isBrowserStartPageActive
  const actions: ChatSpaceSwitcherMenuAction[] = []

  // 只列出真实存在的成员；空分类由末尾唯一的「添加工作区」负责创建，避免重复入口。
  if (visibleSpaceSet.has(WorkspaceSpaceKind.System)) {
    listSystemWorkspaceContexts(currentSession).forEach((context) => {
      const active = context.id === activeMemberSessionId && !isBrowserWorkspaceActive
      actions.push({
        kind: 'system',
        space: WorkspaceSpaceKind.System,
        label: getWorkspaceContextLabel(context, t(spaceLabelKey(WorkspaceSpaceKind.System))),
        detail: t(spaceHintKey(WorkspaceSpaceKind.System)),
        active,
        disabled: active,
        targetContextId: context.id,
      })
    })
    if (enterableSpaceSet.has(WorkspaceSpaceKind.System))
      actions.push({
        kind: 'add-system',
        space: WorkspaceSpaceKind.System,
        label: t('workspace.add'),
        detail: t('workspace.add'),
        active: false,
        disabled: workspace.isMutating,
      })
  }
  // Folder+Session 模型：每个项目成员会话 = 一个项目工作区；选中即切到该成员会话。
  if (visibleSpaceSet.has(WorkspaceSpaceKind.Project)) {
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
  }

  const browserContexts = visibleSpaceSet.has(WorkspaceSpaceKind.Browser)
    ? listBrowserWorkspaceContexts(currentSession)
    : []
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

  if (enterableSpaceSet.has(WorkspaceSpaceKind.Browser))
    actions.push({
      kind: 'add-browser',
      space: WorkspaceSpaceKind.Browser,
      label: t('workspace.add'),
      detail: t('workspace.add'),
      active: false,
      disabled: workspace.isMutating,
    })
  if (enterableSpaceSet.has(WorkspaceSpaceKind.Project))
    actions.push({
      kind: 'add-project',
      space: WorkspaceSpaceKind.Project,
      label: t('workspace.add'),
      detail: t('workspace.add'),
      active: false,
      disabled: workspace.isMutating,
    })
  for (const space of visibleSpaces) {
    if (BaseWorkspaceSpaceKinds.has(space)) continue
    if (!isRootBoundSpace(space)) continue
    listWorkspaceContextsForSpace(currentSession, space).forEach((context) => {
      const active = context.id === activeMemberSessionId
      actions.push({
        kind: 'project-root',
        space,
        label: getWorkspaceContextLabel(
          context,
          context.rootPath ? getWorkspaceLabel(context.rootPath) : t(spaceLabelKey(space))
        ),
        detail: t(spaceHintKey(space)),
        active,
        disabled: active,
        targetPath: toOptional(context.rootPath),
        targetContextId: context.id,
      })
    })
    if (enterableSpaceSet.has(space) && hasWorkspaceSpaceToolScope(space, 'engine')) {
      actions.push({
        kind: 'add-engine',
        space,
        label: t('workspace.add'),
        detail: t('workspace.add'),
        active: false,
        disabled: workspace.isMutating,
      })
    }
  }
  return actions
}
