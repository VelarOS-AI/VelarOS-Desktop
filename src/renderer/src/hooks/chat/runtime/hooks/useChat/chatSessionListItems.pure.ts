import { isPresent } from '@velaros-ai/velaros/core'

import { listRootSidebarSessions } from '../../../state/session/chatFolderState'
import { resolveChatSessionInteractionState } from '../../models/chatRuntimeLifecycle'
import type { ChatFolder, ChatSession } from '../../models/chatTypes'

import type { ChatSessionListItem } from './chatContext'

export function toChatSessionListItem(session: ChatSession): ChatSessionListItem {
  return {
    id: session.id,
    corrupted: session.corrupted,
    isFork: Boolean(session.forkOrigin),
    folderId: session.folderId,
    title: session.title,
    archivedAt: session.archivedAt,
    isMemberPinned: session.isMemberPinned,
    createdAt: session.createdAt,
    updatedAt: session.isStreaming
      ? (session.runtime.lastRunStartedAt ?? session.updatedAt)
      : session.updatedAt,
    isStreaming: session.isStreaming,
    interactionState: resolveChatSessionInteractionState(session),
    runtimeStatus: session.runtime.status,
    lastRunStartedAt: session.runtime.lastRunStartedAt,
    lastRunFinishedAt: session.runtime.lastRunFinishedAt,
    isEmpty: !session.messages.length && !session.messagePaging?.totalCount,
  }
}
export function toVisibleChatSessionListItems(
  sessions: readonly ChatSession[],
  folders: readonly ChatFolder[]
): ChatSessionListItem[] {
  const members = sessions.filter(
    (session) =>
      session.folderId !== null &&
      !isPresent(session.archivedAt) &&
      folders.some(
        (folder) =>
          folder.id === session.folderId &&
          !isPresent(folder.archivedAt) &&
          folder.memberSessionIds.includes(session.id)
      )
  )
  return [...listRootSidebarSessions(sessions), ...members].map(toChatSessionListItem)
}
export interface SidebarFolderGroup {
  folderId: string
  title: string
  isPinned: boolean
  archivedAt: Nullable<number>
  createdAt: number
  updatedAt: number
  members: ChatSessionListItem[]
}
export function toSidebarFolderGroups(
  sessions: readonly ChatSession[],
  folders: readonly ChatFolder[]
): SidebarFolderGroup[] {
  const byId = new Map(sessions.map((session) => [session.id, session]))
  return [...folders]
    .sort((left, right) => {
      if (left.isPinned !== right.isPinned) return left.isPinned ? -1 : 1
      if (isPresent(left.sidebarOrder) || isPresent(right.sidebarOrder))
        return (left.sidebarOrder ?? Infinity) - (right.sidebarOrder ?? Infinity)
      return right.createdAt - left.createdAt || left.id.localeCompare(right.id)
    })
    .map((folder) => ({
      folderId: folder.id,
      title: folder.title,
      isPinned: folder.isPinned,
      archivedAt: folder.archivedAt,
      createdAt: folder.createdAt,
      updatedAt: folder.updatedAt,
      members: folder.memberSessionIds
        .map((id) => byId.get(id))
        .filter((session): session is ChatSession => !!session && session.folderId === folder.id)
        .sort((left, right) => Number(right.isMemberPinned) - Number(left.isMemberPinned))
        .map(toChatSessionListItem),
    }))
}
export interface ChatSessionListStateSlice {
  sessions: ChatSessionListItem[]
  folderGroups: SidebarFolderGroup[]
  archivedFolderGroups: SidebarFolderGroup[]
  archivedSessions: ChatSessionListItem[]
  activeSessionId: string
  diskSessionHydrated: boolean
  isStreaming: boolean
}
function sameItems(
  left: readonly ChatSessionListItem[],
  right: readonly ChatSessionListItem[]
): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => {
      const next = right[index]!
      return (
        item.id === next.id &&
        item.isFork === next.isFork &&
        item.corrupted === next.corrupted &&
        item.folderId === next.folderId &&
        item.title === next.title &&
        item.archivedAt === next.archivedAt &&
        item.isMemberPinned === next.isMemberPinned &&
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
  )
}
function sameGroups(
  left: readonly SidebarFolderGroup[],
  right: readonly SidebarFolderGroup[]
): boolean {
  return (
    left.length === right.length &&
    left.every((group, index) => {
      const next = right[index]!
      return (
        group.folderId === next.folderId &&
        group.title === next.title &&
        group.isPinned === next.isPinned &&
        group.archivedAt === next.archivedAt &&
        group.createdAt === next.createdAt &&
        group.updatedAt === next.updatedAt &&
        sameItems(group.members, next.members)
      )
    })
  )
}
export function areChatSessionListStateSlicesEqual(
  left: ChatSessionListStateSlice,
  right: ChatSessionListStateSlice
): boolean {
  return (
    left.activeSessionId === right.activeSessionId &&
    left.diskSessionHydrated === right.diskSessionHydrated &&
    left.isStreaming === right.isStreaming &&
    sameItems(left.sessions, right.sessions) &&
    sameItems(left.archivedSessions, right.archivedSessions) &&
    sameGroups(left.folderGroups, right.folderGroups) &&
    sameGroups(left.archivedFolderGroups, right.archivedFolderGroups)
  )
}
