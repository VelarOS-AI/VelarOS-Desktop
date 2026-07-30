import { toNullable } from '@velaros-ai/core'

import type { ChatSession } from '@hooks/chat'
import {
  isPageVisible,
  type PageDefinition,
  type PageGateContext,
  type PageSessionKind,
} from '@/config/pages.config'

type SidebarPaneSession = Pick<ChatSession, 'kind'>

export interface SidebarSessionPaneState<TSession extends SidebarPaneSession> {
  visible: boolean
  mode: Nullable<PageSessionKind>
  sessions: TSession[]
}

export interface SidebarSessionFolderGroupVisibilityCandidate {
  kind: string
  surfaceScope?: LooseOptional<{
    surface?: LooseOptional<string>
    projectRoot?: LooseOptional<string>
  }>
  folderTitle?: LooseOptional<string>
  members: readonly SidebarSessionFolderGroupVisibilityMemberCandidate[]
}

export interface SidebarSessionFolderGroupVisibilityMemberCandidate {
  workspaceRoot?: LooseOptional<string>
  workspaceTitle?: LooseOptional<string>
  browserSiteUrl?: LooseOptional<string>
}

function trimOptionalText(value: LooseOptional<string>): string {
  return value?.trim() ?? ''
}

function getPathBasename(path: string): string {
  const normalizedPath = path.trim().replace(/[\\/]+$/, '')
  if (!normalizedPath) return ''

  return normalizedPath.split(/[\\/]+/).at(-1) ?? ''
}

function isInvalidUnscopedProjectFolderGroup(
  group: SidebarSessionFolderGroupVisibilityCandidate
): boolean {
  if (group.kind !== 'chat' || toNullable(group.surfaceScope)) return false
  if (group.members.length !== 1) return false

  const member = group.members[0]
  const folderTitle = trimOptionalText(group.folderTitle)
  const workspaceTitle = trimOptionalText(member?.workspaceTitle)
  const workspaceRoot = trimOptionalText(member?.workspaceRoot)
  if (!folderTitle || !workspaceTitle || !workspaceRoot) return false

  return folderTitle === workspaceTitle && getPathBasename(workspaceRoot) === workspaceTitle
}

export function isSidebarSessionFolderGroupVisibleInGlobalPane(
  group: SidebarSessionFolderGroupVisibilityCandidate
): boolean {
  if (toNullable(group.surfaceScope)) return false

  return !isInvalidUnscopedProjectFolderGroup(group)
}

export function resolveSidebarSessionPane<TSession extends SidebarPaneSession>({
  activePageDefinition,
  pageGateContext,
  sessions,
}: {
  activePageDefinition: Pick<PageDefinition, 'devGate' | 'sessionKind'>
  pageGateContext: PageGateContext
  sessions: readonly TSession[]
}): SidebarSessionPaneState<TSession> {
  // 会话是侧边栏的常驻导航，不应随工作台、记忆、任务或设置等页面一起卸载。
  // 只有可见页面显式声明了专属会话类型时才切换类型，其余页面继续展示聊天会话。
  const mode =
    isPageVisible(activePageDefinition, pageGateContext) && activePageDefinition.sessionKind
      ? activePageDefinition.sessionKind
      : 'chat'
  return {
    visible: true,
    mode,
    sessions: sessions.filter((session) => session.kind === mode),
  }
}
