import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import type { ChatSession, ChatSessionKind, ChatWorkspaceContext } from '../../models/chatTypes'

import type { ChatSessionListItem } from './chatContext'

export function resolveChatSessionListItemId(
  sessionId: string,
  workspaceContextId: string
): string {
  return `${sessionId}:workspace:${workspaceContextId}`
}

function hasWorkspaceContextMessages(context: ChatWorkspaceContext): boolean {
  return !context.messages.isEmpty || (context.messagePaging?.totalCount ?? 0) > 0
}

function resolveWorkspaceContextUpdatedAt(context: ChatWorkspaceContext): number {
  if (!context.isStreaming) return context.updatedAt

  return context.runtime.lastRunStartedAt ?? context.updatedAt
}

/**
 * 一个成员会话 → 一个列表项。`id` = folderId（分组/会话维度），`workspaceContextId` = 成员会话 id
 * （选择维度，selectSession(folderId, memberId) 用）。同 folder 的成员项共享 id，天然可按 folder 分组。
 */
export function toChatSessionListItems(session: ChatSession): ChatSessionListItem[] {
  return [
    {
      id: session.folderId,
      itemId: resolveChatSessionListItemId(session.folderId, session.id),
      workspaceContextId: session.id,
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
 * Folder 分组视图（侧边栏折叠态 + 右侧切换器共用的同一份数据）：
 * 一个 folder = 一个容器 session，其成员 = 各工作区会话（迁移期即 workspaceContexts）。
 * 这是「切浏览器在侧边栏多冒一行」的修复基础：不再平铺每个工作区一行，而是按 folder 折叠、展开见成员。
 */
export interface ChatSessionFolderGroup {
  folderId: string
  title: string
  kind: ChatSessionKind
  createdAt: number
  updatedAt: number
  members: ChatSessionListItem[]
  /** 活跃成员的 itemId（折叠态显示它；右侧切换器高亮它）。 */
  activeMemberItemId: string
}

export function toChatSessionFolderGroups(
  sessions: readonly ChatSession[]
): ChatSessionFolderGroup[] {
  return sessions.map((session) => {
    const members = toChatSessionListItems(session)
    return {
      folderId: session.id,
      title: session.title,
      kind: session.kind,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      members,
      activeMemberItemId: resolveChatSessionListItemId(
        session.id,
        session.id
      ),
    }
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
      item.workspaceContextId === next.workspaceContextId &&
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
