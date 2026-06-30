import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { deriveSessionTitle } from '../../../state/session/chatSessionMessageState'
import type {
  ChatFolder,
  ChatSession,
  ChatSessionKind,
  ChatWorkspaceContext,
} from '../../models/chatTypes'

import type { ChatSessionListItem } from './chatContext'

export function resolveChatSessionListItemId(
  folderId: string,
  memberSessionId: string
): string {
  return `${folderId}:member:${memberSessionId}`
}

function hasWorkspaceContextMessages(context: ChatWorkspaceContext): boolean {
  return !context.messages.isEmpty || (context.messagePaging?.totalCount ?? 0) > 0
}

function resolveWorkspaceContextUpdatedAt(context: ChatWorkspaceContext): number {
  if (!context.isStreaming) return context.updatedAt

  return context.runtime.lastRunStartedAt ?? context.updatedAt
}

/**
 * 一个成员会话 → 一个列表项。`id` = folderId（分组/会话维度），`memberSessionId` = 成员会话 id
 * （选择维度，selectSession(folderId, memberId) 用）。同 folder 的成员项共享 id，天然可按 folder 分组。
 */
export function toChatSessionListItems(session: ChatSession): ChatSessionListItem[] {
  return [
    {
      id: session.folderId,
      itemId: resolveChatSessionListItemId(session.folderId, session.id),
      memberSessionId: session.id,
      workspaceTitle: session.title,
      workspaceSpace: session.space as WorkspaceSpaceKind,
      workspaceRoot: session.rootPath,
      browserSiteUrl: session.browserSiteUrl,
      kind: session.kind,
      title: session.title,
      createdAt: session.createdAt,
      updatedAt: resolveWorkspaceContextUpdatedAt(session),
      isStreaming: session.isStreaming,
      isEmpty: !hasWorkspaceContextMessages(session),
      crewAgentRuns: session.crewAgentRuns,
    },
  ]
}

/**
 * 侧边栏 folder 分组视图：一个 folder（目录/对话）一行，可折叠，展开后是它的各工作区成员行。
 * 这是「切浏览器在侧边栏多冒一行」的修复：工作区不再平铺为顶层独立行，而是嵌套在其 folder 下。
 */
export interface SidebarFolderGroup {
  folderId: string
  title: string
  kind: ChatSessionKind
  createdAt: number
  updatedAt: number
  /** 该 folder 的工作区成员行（系统/项目/浏览器各一行）。 */
  members: ChatSessionListItem[]
  /** 活跃成员的 itemId（折叠态显示它、展开态高亮它）。 */
  activeMemberItemId: string
}

/**
 * 按 folder 分组：folder 顺序取自已排序 sessions 里各 folder 的首次出现（保持近用优先），
 * 成员顺序取自 folder.memberSessionIds。空 folder（无任何成员）被跳过。
 */
export function toSidebarFolderGroups(
  sessions: readonly ChatSession[],
  folders: readonly ChatFolder[]
): SidebarFolderGroup[] {
  const sessionById = new Map(sessions.map((session) => [session.id, session]))
  const folderById = new Map(folders.map((folder) => [folder.id, folder]))
  const orderedFolderIds: string[] = []
  const seen = new Set<string>()
  for (const session of sessions) {
    if (seen.has(session.folderId) || !folderById.has(session.folderId)) continue
    seen.add(session.folderId)
    orderedFolderIds.push(session.folderId)
  }

  return orderedFolderIds.flatMap((folderId) => {
    const folder = folderById.get(folderId)
    if (!folder) return []
    const memberSessions = folder.memberSessionIds
      .map((memberId) => sessionById.get(memberId))
      .filter((session): session is ChatSession => !!session)
    const members = memberSessions.flatMap(toChatSessionListItems)
    if (members.isEmpty) return []
    // 对话名（侧边栏一行）= 活跃成员对话内容派生的主题；为空（新会话）时交由侧边栏兜底文案。
    // 与 member.title（工作区身份名）解耦：成员行/切换器仍显示工作区自己的名称。
    const activeMemberSession =
      memberSessions.find((session) => session.id === folder.activeMemberSessionId) ??
      memberSessions[0]
    const conversationTitle = deriveSessionTitle(activeMemberSession?.messages ?? [])
    return [
      {
        folderId: folder.id,
        title: conversationTitle,
        kind: folder.kind,
        createdAt: folder.createdAt,
        updatedAt: folder.updatedAt,
        members,
        activeMemberItemId: resolveChatSessionListItemId(
          folder.id,
          folder.activeMemberSessionId
        ),
      },
    ]
  })
}

export function areChatSessionListItemsEqual(
  left: readonly ChatSessionListItem[],
  right: readonly ChatSessionListItem[]
): boolean {
  if (left.length !== right.length) return false

  return left.every((item, index) => {
    const next = right[index]
    return (
      !!next &&
      item.id === next.id &&
      item.itemId === next.itemId &&
      item.memberSessionId === next.memberSessionId &&
      item.workspaceTitle === next.workspaceTitle &&
      item.workspaceSpace === next.workspaceSpace &&
      item.workspaceRoot === next.workspaceRoot &&
      item.browserSiteUrl === next.browserSiteUrl &&
      item.kind === next.kind &&
      item.title === next.title &&
      item.createdAt === next.createdAt &&
      item.updatedAt === next.updatedAt &&
      item.isStreaming === next.isStreaming &&
      item.isEmpty === next.isEmpty &&
      item.crewAgentRuns === next.crewAgentRuns
    )
  })
}
