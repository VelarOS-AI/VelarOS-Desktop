import { isEmpty, isPresent } from '@velaros-ai/velaros/core'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import {
  findArchivedFolderMember,
  getVisibleFolderMemberSessionIds,
} from '../../../state/session/chatFolderArchiveState.pure'
import { resolveChatSessionInteractionState } from '../../models/chatRuntimeLifecycle'
import type { ChatFolder, ChatSession } from '../../models/chatTypes'

import type { ChatSessionListItem } from './chatContext'

function hasWorkspaceContextMessages(context: ChatSession): boolean {
  return !isEmpty(context.messages) || (context.messagePaging?.totalCount ?? 0) > 0
}

function resolveWorkspaceContextUpdatedAt(context: ChatSession): number {
  if (!context.isStreaming) return context.updatedAt

  return context.runtime.lastRunStartedAt ?? context.updatedAt
}

/** 一个会话对应一个列表项，文件夹归属只用于组织展示。 */
export function toChatSessionListItems(session: ChatSession): ChatSessionListItem[] {
  return [
    {
      id: session.id,
      folderId: session.folderId,
      itemId: `session:${session.id}`,
      memberSessionId: session.id,
      workspaceTitle: session.title,
      workspaceSpace: session.space as WorkspaceSpaceKind,
      workspaceRoot: session.rootPath,
      browserSiteUrl: session.browserSiteUrl,
      isMemberPinned: session.isMemberPinned,
      title: session.title,
      createdAt: session.createdAt,
      updatedAt: resolveWorkspaceContextUpdatedAt(session),
      isStreaming: session.isStreaming,
      interactionState: resolveChatSessionInteractionState(session),
      runtimeStatus: session.runtime.status,
      lastRunStartedAt: session.runtime.lastRunStartedAt,
      lastRunFinishedAt: session.runtime.lastRunFinishedAt,
      isEmpty: !hasWorkspaceContextMessages(session),
    },
  ]
}

/** 返回可见的根层会话和文件夹成员，不聚合会话身份。 */
export function toVisibleChatSessionListItems(
  sessions: readonly ChatSession[],
  folders: readonly ChatFolder[]
): ChatSessionListItem[] {
  const folderById = new Map(folders.map((folder) => [folder.id, folder]))
  return sessions
    .filter((session) => {
      if (isPresent(session.archivedAt)) return false
      if (session.folderId === null) return true
      const folder = folderById.get(session.folderId)
      return (
        !!folder &&
        folder.memberSessionIds.includes(session.id) &&
        !isPresent(folder.archivedAt) &&
        !findArchivedFolderMember(folder, session.id)
      )
    })
    .flatMap(toChatSessionListItems)
}

/** 文件夹分组视图，保留空文件夹和用户命名。 */
export interface SidebarFolderGroup {
  folderId: string
  folderTitle: string
  title: string
  isPinned: boolean
  archivedAt: Nullable<number>
  createdAt: number
  updatedAt: number
  /** 该 folder 的工作区成员行（系统/项目/浏览器各一行）。 */
  members: ChatSessionListItem[]
  /** 单独归档的工作区成员，仅供归档管理页消费。 */
  archivedMembers: Array<{
    member: ChatSessionListItem
    archivedAt: number
  }>
  /** 活跃成员的 itemId（折叠态显示它、展开态高亮它）。 */
  activeMemberItemId: string
}

function orderFolderMemberSessions(
  folder: ChatFolder,
  sessions: readonly ChatSession[]
): ChatSession[] {
  const indexByMemberId = new Map(
    folder.memberSessionIds.map((memberId, index) => [memberId, index])
  )

  return [...sessions].sort((left, right) => {
    if (left.isMemberPinned !== right.isMemberPinned) return left.isMemberPinned ? -1 : 1
    return (indexByMemberId.get(left.id) ?? 0) - (indexByMemberId.get(right.id) ?? 0)
  })
}

/**
 * 按 folder 分组：置顶优先，其次手动 sidebarOrder，最后按 createdAt 新到旧。
 * 成员顺序取自 folder.memberSessionIds。空 folder 仍显示为 folder 行，等待用户显式添加工作区。
 */
export function toSidebarFolderGroups(
  sessions: readonly ChatSession[],
  folders: readonly ChatFolder[]
): SidebarFolderGroup[] {
  const sessionById = new Map(sessions.map((session) => [session.id, session]))
  const orderedFolders = [...folders].sort((left, right) => {
    if (left.isPinned !== right.isPinned) return left.isPinned ? -1 : 1

    const leftSidebarOrder = left.sidebarOrder
    const rightSidebarOrder = right.sidebarOrder
    const leftHasSidebarOrder = isPresent(leftSidebarOrder)
    const rightHasSidebarOrder = isPresent(rightSidebarOrder)
    if (leftHasSidebarOrder && rightHasSidebarOrder) {
      const orderDelta = leftSidebarOrder - rightSidebarOrder
      if (orderDelta !== 0) return orderDelta
    }
    if (leftHasSidebarOrder) return -1
    if (rightHasSidebarOrder) return 1

    const createdDelta = right.createdAt - left.createdAt
    if (createdDelta !== 0) return createdDelta
    return left.id.localeCompare(right.id)
  })

  return orderedFolders.flatMap((folder) => {
    const allMemberSessions = orderFolderMemberSessions(
      folder,
      folder.memberSessionIds
        .map((memberId) => sessionById.get(memberId))
        .filter((session): session is ChatSession => !!session && session.folderId === folder.id)
    )
    const visibleMemberSessionIds = new Set(getVisibleFolderMemberSessionIds(folder))
    const memberSessions = allMemberSessions.filter((session) =>
      visibleMemberSessionIds.has(session.id)
    )
    const members = memberSessions.flatMap((session) => toChatSessionListItems(session))
    const archivedMembers = allMemberSessions.flatMap((session) => {
      const archived = findArchivedFolderMember(folder, session.id)
      return archived
        ? [
            {
              member: toChatSessionListItems(session)[0],
              archivedAt: archived.archivedAt,
            },
          ]
        : []
    })
    return [
      {
        folderId: folder.id,
        folderTitle: folder.title,
        title: folder.title,
        isPinned: folder.isPinned,
        archivedAt: folder.archivedAt,
        createdAt: folder.createdAt,
        updatedAt: folder.updatedAt,
        members,
        archivedMembers,
        activeMemberItemId: `session:${folder.activeMemberSessionId}`,
      },
    ]
  })
}

function areSidebarFolderGroupsEqual(
  left: readonly SidebarFolderGroup[],
  right: readonly SidebarFolderGroup[]
): boolean {
  if (left.length !== right.length) return false

  return left.every((group, index) => {
    const next = right[index]
    return (
      !!next &&
      group.folderId === next.folderId &&
      group.folderTitle === next.folderTitle &&
      group.title === next.title &&
      group.isPinned === next.isPinned &&
      group.archivedAt === next.archivedAt &&
      group.createdAt === next.createdAt &&
      group.updatedAt === next.updatedAt &&
      group.activeMemberItemId === next.activeMemberItemId &&
      areChatSessionListItemsEqual(group.members, next.members) &&
      group.archivedMembers.length === next.archivedMembers.length &&
      group.archivedMembers.every((entry, archivedIndex) => {
        const nextEntry = next.archivedMembers[archivedIndex]
        return (
          !!nextEntry &&
          entry.archivedAt === nextEntry.archivedAt &&
          areChatSessionListItemsEqual([entry.member], [nextEntry.member])
        )
      })
    )
  })
}

/** 侧边栏会话列表低频切片：仅列表结构/标题/流式标记变化时更新，隔离消息级高频重渲染。 */
export interface ChatSessionListStateSlice {
  sessions: ChatSessionListItem[]
  folderGroups: SidebarFolderGroup[]
  archivedFolderGroups: SidebarFolderGroup[]
  archivedWorkspaceGroups: SidebarFolderGroup[]
  archivedRootSessions: ChatSessionListItem[]
  activeSessionId: string
  diskSessionHydrated: boolean
  isStreaming: boolean
}

export function areChatSessionListStateSlicesEqual(
  left: ChatSessionListStateSlice,
  right: ChatSessionListStateSlice
): boolean {
  return (
    left.activeSessionId === right.activeSessionId &&
    left.diskSessionHydrated === right.diskSessionHydrated &&
    left.isStreaming === right.isStreaming &&
    areChatSessionListItemsEqual(left.sessions, right.sessions) &&
    areChatSessionListItemsEqual(left.archivedRootSessions, right.archivedRootSessions) &&
    areSidebarFolderGroupsEqual(left.folderGroups, right.folderGroups) &&
    areSidebarFolderGroupsEqual(left.archivedFolderGroups, right.archivedFolderGroups) &&
    areSidebarFolderGroupsEqual(left.archivedWorkspaceGroups, right.archivedWorkspaceGroups)
  )
}

function areChatSessionListItemsEqual(
  left: readonly ChatSessionListItem[],
  right: readonly ChatSessionListItem[]
): boolean {
  if (left.length !== right.length) return false

  return left.every((item, index) => {
    const next = right[index]
    return (
      !!next &&
      item.id === next.id &&
      item.folderId === next.folderId &&
      item.itemId === next.itemId &&
      item.memberSessionId === next.memberSessionId &&
      item.workspaceTitle === next.workspaceTitle &&
      item.workspaceSpace === next.workspaceSpace &&
      item.workspaceRoot === next.workspaceRoot &&
      item.browserSiteUrl === next.browserSiteUrl &&
      item.isMemberPinned === next.isMemberPinned &&
      item.title === next.title &&
      item.createdAt === next.createdAt &&
      item.updatedAt === next.updatedAt &&
      item.isStreaming === next.isStreaming &&
      item.interactionState === next.interactionState &&
      item.runtimeStatus === next.runtimeStatus &&
      item.lastRunStartedAt === next.lastRunStartedAt &&
      item.lastRunFinishedAt === next.lastRunFinishedAt &&
      item.isEmpty === next.isEmpty
    )
  })
}
