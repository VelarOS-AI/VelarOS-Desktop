/** 对话、成员关系与排序的内存状态操作；磁盘协议由 chatSessionPersistence 持有。 */
import { isPresent } from '@velaros-ai/velaros/core'

import type { ChatFolder, ChatSession, ChatState } from '../../runtime/models/chatTypes'

import {
  findArchivedFolderMember,
  getVisibleFolderMemberSessionIds,
  isFolderMemberArchived,
} from './chatFolderArchiveState.pure'
import { createFolder } from './chatSessionFactories'

export function sortSessions(sessions: ChatSession[]): ChatSession[] {
  return [...sessions].sort((left, right) => right.updatedAt - left.updatedAt)
}

/** 首屏由 store 的占位会话承载；磁盘水合前不创建持久对话。 */
export function createInitialState(): ChatState {
  return { folders: [], sessions: [], activeFolderId: '' }
}

interface CreateEmptyFolderInChatStateResult {
  state: ChatState
  folder: ChatFolder
}

export function createEmptyFolderInChatState(
  state: ChatState,
  options: { readonly title?: string } = {}
): CreateEmptyFolderInChatStateResult {
  const folder = createFolder({ title: options.title })
  return {
    folder,
    state: {
      ...state,
      folders: [folder, ...state.folders],
      activeFolderId: folder.id,
    },
  }
}

/** 更新指定成员会话（成员即视图，不再有容器投影）。 */
export function updateSession(
  state: ChatState,
  sessionId: string,
  updater: (session: ChatSession) => ChatSession
): ChatState {
  return {
    ...state,
    sessions: state.sessions.map((session) =>
      session.id === sessionId ? updater(session) : session
    ),
  }
}

export function reorderSidebarFolders(
  state: ChatState,
  orderedFolderIds: readonly string[]
): ChatState {
  const orderByFolderId = new Map(orderedFolderIds.map((folderId, index) => [folderId, index]))

  return {
    ...state,
    folders: state.folders.map((folder) => {
      const sidebarOrder = orderByFolderId.get(folder.id)
      return isPresent(sidebarOrder) ? { ...folder, sidebarOrder } : folder
    }),
  }
}

export function setSidebarFolderPinned(
  state: ChatState,
  folderId: string,
  isPinned: boolean
): ChatState {
  return {
    ...state,
    folders: state.folders.map((folder) =>
      folder.id === folderId ? { ...folder, isPinned } : folder
    ),
  }
}

export function setSidebarFolderMemberPinned(
  state: ChatState,
  memberSessionId: string,
  isMemberPinned: boolean
): ChatState {
  return {
    ...state,
    sessions: state.sessions.map((session) =>
      session.id === memberSessionId ? { ...session, isMemberPinned } : session
    ),
  }
}

type SidebarFolderMemberMovePlacement = 'before' | 'after' | 'inside'

export interface SidebarFolderMemberMoveRequest {
  memberSessionId: string
  targetFolderId: string
  targetMemberSessionId?: LooseOptional<string>
  placement?: SidebarFolderMemberMovePlacement
}

function resolveInsertedMemberIds(
  memberIds: readonly string[],
  memberSessionId: string,
  targetMemberSessionId?: LooseOptional<string>,
  placement: SidebarFolderMemberMovePlacement = 'inside'
): string[] {
  const next = memberIds.filter((id) => id !== memberSessionId)
  const targetMemberId = targetMemberSessionId?.trim()
  const targetIndex = targetMemberId ? next.indexOf(targetMemberId) : -1
  const insertIndex = targetIndex >= 0 ? targetIndex + (placement === 'after' ? 1 : 0) : next.length
  next.splice(insertIndex, 0, memberSessionId)
  return next
}

function resolveMovedFolderActiveMemberId(
  folder: ChatFolder,
  memberSessionIds: string[],
  fallbackMemberSessionId: string
): string {
  if (memberSessionIds.includes(folder.activeMemberSessionId)) return folder.activeMemberSessionId
  return (
    getVisibleFolderMemberSessionIds({ ...folder, memberSessionIds })[0] ?? fallbackMemberSessionId
  )
}

export function moveSidebarFolderMember(
  state: ChatState,
  request: SidebarFolderMemberMoveRequest
): ChatState {
  const memberSessionId = request.memberSessionId.trim()
  const targetFolderId = request.targetFolderId.trim()
  if (!memberSessionId || !targetFolderId) return state

  const movingSession = state.sessions.find((session) => session.id === memberSessionId)
  const sourceFolder = movingSession
    ? state.folders.find((folder) => folder.id === movingSession.folderId)
    : null
  const targetFolder = state.folders.find((folder) => folder.id === targetFolderId)
  if (!movingSession || !sourceFolder || !targetFolder) return state

  const sourceMemberIds = sourceFolder.memberSessionIds.filter((id) => id !== memberSessionId)
  const sameFolder = sourceFolder.id === targetFolder.id
  const targetBaseMemberIds = sameFolder
    ? sourceMemberIds
    : targetFolder.memberSessionIds.filter((id) => id !== memberSessionId)
  const targetMemberIds = resolveInsertedMemberIds(
    targetBaseMemberIds,
    memberSessionId,
    request.targetMemberSessionId,
    request.placement
  )
  if (
    sameFolder &&
    sourceFolder.memberSessionIds.length === targetMemberIds.length &&
    sourceFolder.memberSessionIds.every((id, index) => id === targetMemberIds[index])
  )
    return state

  const folders = state.folders.map((folder) => {
    if (folder.id === sourceFolder.id && sameFolder)
      return {
        ...folder,
        memberSessionIds: targetMemberIds,
        activeMemberSessionId: resolveMovedFolderActiveMemberId(
          folder,
          targetMemberIds,
          memberSessionId
        ),
      }

    if (folder.id === sourceFolder.id)
      return {
        ...folder,
        memberSessionIds: sourceMemberIds,
        activeMemberSessionId: resolveMovedFolderActiveMemberId(folder, sourceMemberIds, ''),
      }

    if (folder.id === targetFolder.id)
      return {
        ...folder,
        memberSessionIds: targetMemberIds,
        activeMemberSessionId: memberSessionId,
      }

    return folder
  })

  const activeFolderId =
    state.activeFolderId === sourceFolder.id &&
    sourceFolder.activeMemberSessionId === memberSessionId
      ? targetFolder.id
      : state.activeFolderId

  return {
    ...state,
    folders,
    sessions: state.sessions.map((session) =>
      session.id === memberSessionId ? { ...session, folderId: targetFolder.id } : session
    ),
    activeFolderId,
  }
}

export function deleteFolderFromChatState(state: ChatState, folderId: string): ChatState {
  const remainingFolders = state.folders.filter((folder) => folder.id !== folderId)
  const remainingSessions = state.sessions.filter((session) => session.folderId !== folderId)
  const activeFolderId =
    state.activeFolderId === folderId ||
    !remainingFolders.some((folder) => folder.id === state.activeFolderId)
      ? ''
      : state.activeFolderId

  return {
    ...state,
    folders: remainingFolders,
    sessions: remainingSessions,
    activeFolderId,
  }
}

/**
 * # 归档的两条轴（`folder.archivedAt` / `folder.archivedMembers`）**正交**
 *
 * 「整条对话归档」与「对话内某个工作区归档」是两件独立的事，各自只读写自己那一格，
 * 任何一侧都**不许改写另一侧**。
 *
 * 两轴可以共存：一条已归档的对话里仍可以有单独归档的成员，folder 恢复后它们继续保持归档。
 *
 * **唯一的例外**是 `restoreSingleMemberFromArchivedFolderInChatState`——用户在归档页明确表达
 * 「整条已归档的对话里我只要这一个工作区回来」时，两格必须一起写才自洽。它被单独拎成一个具名
 * 函数、且要求调用方先向用户说明代价，正是为了这次改写有名有姓，而不是藏在恢复单个成员的路径里。
 */

/** 归档只改变 folder 可见性；成员会话、消息、工作区快照与成员归档轴全部保留。 */
export function archiveFolderInChatState(
  state: ChatState,
  folderId: string,
  archivedAt = Date.now()
): ChatState {
  const target = state.folders.find((folder) => folder.id === folderId)
  if (!target || isPresent(target.archivedAt)) return state

  // `isPinned` 不清：置顶是用户对这条对话的排序意图，归档只是把它移出列表。清掉等于让
  // 「归档→恢复」变成有损往返（恢复回来置顶没了），而置顶在归档区本就不参与任何排序。
  return {
    ...state,
    folders: state.folders.map((folder) =>
      folder.id === folderId ? { ...folder, archivedAt, updatedAt: archivedAt } : folder
    ),
    activeFolderId: state.activeFolderId === folderId ? '' : state.activeFolderId,
  }
}

/** 取消归档后恢复到原列表，但不抢占用户当前正在查看的会话。成员归档轴原样保留。 */
export function unarchiveFolderInChatState(state: ChatState, folderId: string): ChatState {
  const target = state.folders.find((folder) => folder.id === folderId)
  if (!target || !isPresent(target.archivedAt)) return state

  const restoredAt = Date.now()
  return {
    ...state,
    folders: state.folders.map((folder) =>
      folder.id === folderId ? { ...folder, archivedAt: null, updatedAt: restoredAt } : folder
    ),
  }
}

/**
 * 单独归档一个工作区成员；folder 的归档态与其他成员保持不变。
 *
 * 不看 `folder.archivedAt`：两轴正交，归档 folder 里再单独归档一个成员是合法组合
 * （folder 恢复后该成员仍归档）。此处曾在 folder 已归档时直接 return，与恢复方向不对称。
 */
export function archiveFolderMemberInChatState(
  state: ChatState,
  memberSessionId: string,
  archivedAt = Date.now()
): ChatState {
  const session = state.sessions.find((entry) => entry.id === memberSessionId)
  const folder = session ? state.folders.find((entry) => entry.id === session.folderId) : null
  if (
    !session ||
    !folder ||
    !folder.memberSessionIds.includes(memberSessionId) ||
    isFolderMemberArchived(folder, memberSessionId)
  )
    return state

  const archivedMembers = [...folder.archivedMembers, { memberSessionId, archivedAt }]
  const visibleMemberSessionIds = folder.memberSessionIds.filter(
    (id) => !archivedMembers.some((entry) => entry.memberSessionId === id)
  )
  const activeMemberSessionId =
    folder.activeMemberSessionId === memberSessionId ||
    !visibleMemberSessionIds.includes(folder.activeMemberSessionId)
      ? (visibleMemberSessionIds[0] ?? '')
      : folder.activeMemberSessionId

  return {
    ...state,
    folders: state.folders.map((entry) =>
      entry.id === folder.id
        ? {
            ...entry,
            archivedMembers,
            activeMemberSessionId,
            updatedAt: archivedAt,
          }
        : entry
    ),
  }
}

/**
 * 恢复单个工作区成员——**只**把它从 `archivedMembers` 里摘掉。
 *
 * folder 的归档态一格都不碰：整条对话要回来就点 folder 级恢复，那是另一条轴上的另一次点击。
 * 没有对应成员归档记录时原样返回（不再借 `folder.archivedAt` 编一条出来）。
 * 除非当前没有可见成员，否则不改变活跃工作区。
 */
export function unarchiveFolderMemberInChatState(
  state: ChatState,
  memberSessionId: string
): ChatState {
  const session = state.sessions.find((entry) => entry.id === memberSessionId)
  const folder = session ? state.folders.find((entry) => entry.id === session.folderId) : null
  if (!session || !folder || !folder.memberSessionIds.includes(memberSessionId)) return state
  if (!findArchivedFolderMember(folder, memberSessionId)) return state

  const restoredAt = Date.now()
  const archivedMembers = folder.archivedMembers.filter(
    (entry) => entry.memberSessionId !== memberSessionId
  )
  const visibleMemberSessionIds = folder.memberSessionIds.filter(
    (id) => !archivedMembers.some((entry) => entry.memberSessionId === id)
  )
  const activeMemberSessionId = visibleMemberSessionIds.includes(folder.activeMemberSessionId)
    ? folder.activeMemberSessionId
    : memberSessionId

  return {
    ...state,
    folders: state.folders.map((entry) =>
      entry.id === folder.id
        ? {
            ...entry,
            archivedMembers,
            activeMemberSessionId,
            updatedAt: restoredAt,
          }
        : entry
    ),
  }
}

/**
 * 从一条**整体已归档**的对话里只恢复一个工作区。
 *
 * 两轴正交不等于 folder 轴里的成员只能只读：整条归档时每个工作区仍是一个可单独处置的实体，
 * 用户在归档页点某个工作区的「取消归档」，意思只能是「只要这一个回来」。落到两轴上唯一自洽的
 * 写法就是：folder 轴解除归档 + 其余成员各补一条成员归档记录，时间戳沿用 folder 原本的
 * `archivedAt`（不盖成 now——那是伪造归档时间）。
 *
 * 所以这是**唯一**允许同时写两格的函数，代价必须在界面上讲明白：调用方在 folder 有多个成员时
 * 必须先向用户说明其余工作区会转成单独归档。它们之后照旧能在「对话内已归档的工作区」里逐个
 * 恢复——不是不可逆，只是不再作为一个整体恢复。要整体恢复就点 folder 级的那颗按钮。
 */
export function restoreSingleMemberFromArchivedFolderInChatState(
  state: ChatState,
  memberSessionId: string
): ChatState {
  const session = state.sessions.find((entry) => entry.id === memberSessionId)
  const folder = session ? state.folders.find((entry) => entry.id === session.folderId) : null
  if (!session || !folder || !folder.memberSessionIds.includes(memberSessionId)) return state
  const folderArchivedAt = folder.archivedAt
  if (!isPresent(folderArchivedAt)) return state

  const restoredAt = Date.now()
  const alreadyArchivedIds = new Set(folder.archivedMembers.map((entry) => entry.memberSessionId))
  const archivedMembers = [
    ...folder.archivedMembers.filter((entry) => entry.memberSessionId !== memberSessionId),
    ...folder.memberSessionIds
      .filter((id) => id !== memberSessionId && !alreadyArchivedIds.has(id))
      .map((id) => ({ memberSessionId: id, archivedAt: folderArchivedAt })),
  ]

  return {
    ...state,
    folders: state.folders.map((entry) =>
      entry.id === folder.id
        ? {
            ...entry,
            archivedAt: null,
            archivedMembers,
            activeMemberSessionId: memberSessionId,
            updatedAt: restoredAt,
          }
        : entry
    ),
  }
}

/** 永久删除单个工作会话；团队容器保留，直到用户明确删除团队。 */
export function deleteFolderMemberFromChatState(
  state: ChatState,
  memberSessionId: string
): ChatState {
  const session = state.sessions.find((entry) => entry.id === memberSessionId)
  const folder = session ? state.folders.find((entry) => entry.id === session.folderId) : null
  if (!session || !folder) return state

  const memberSessionIds = folder.memberSessionIds.filter((id) => id !== memberSessionId)
  const archivedMembers = folder.archivedMembers.filter(
    (entry) => entry.memberSessionId !== memberSessionId
  )
  const visibleMemberSessionIds = memberSessionIds.filter(
    (id) => !archivedMembers.some((entry) => entry.memberSessionId === id)
  )
  const activeMemberSessionId = visibleMemberSessionIds.includes(folder.activeMemberSessionId)
    ? folder.activeMemberSessionId
    : (visibleMemberSessionIds[0] ?? '')
  const updatedAt = Date.now()

  return {
    ...state,
    folders: state.folders.map((entry) =>
      entry.id === folder.id
        ? {
            ...entry,
            memberSessionIds,
            archivedMembers,
            activeMemberSessionId,
            updatedAt,
          }
        : entry
    ),
    sessions: state.sessions.filter((entry) => entry.id !== memberSessionId),
  }
}

/** 把某成员会话设为活跃（并把其所属 folder 设为活跃 folder）。 */
export function selectFolderMemberSession(state: ChatState, sessionId: string): ChatState {
  const session = state.sessions.find((entry) => entry.id === sessionId)
  if (!session) return state
  const folder = state.folders.find((entry) => entry.id === session.folderId)
  if (
    !folder ||
    !folder.memberSessionIds.includes(sessionId) ||
    isPresent(folder.archivedAt) ||
    isFolderMemberArchived(folder, sessionId)
  )
    return state
  return {
    ...state,
    activeFolderId: folder.id,
    folders: state.folders.map((folder) =>
      folder.id === session.folderId
        ? {
            ...folder,
            activeMemberSessionId: sessionId,
            updatedAt: Date.now(),
          }
        : folder
    ),
  }
}
