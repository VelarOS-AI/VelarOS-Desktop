/** 会话与可选文件夹的组织操作；执行身份与资源绑定各自由其所属模块持有。 */
import { isPresent } from '@velaros-ai/velaros/core'

import type { ChatFolder, ChatSession, ChatState } from '../../runtime/models/chatTypes'

import { createFolder } from './chatSessionFactories'
import { getSelectedChatSession } from './chatSessionSelection.pure'

export function sortSessions(sessions: ChatSession[]): ChatSession[] {
  return [...sessions].sort((left, right) => right.updatedAt - left.updatedAt)
}

export function listRootSidebarSessions(sessions: readonly ChatSession[]): ChatSession[] {
  return sessions
    .filter((session) => session.folderId === null && !isPresent(session.archivedAt))
    .sort((left, right) => {
      if (left.isMemberPinned !== right.isMemberPinned) return left.isMemberPinned ? -1 : 1
      if (left.rootSidebarOrder !== null && right.rootSidebarOrder !== null)
        return left.rootSidebarOrder - right.rootSidebarOrder
      if (left.rootSidebarOrder !== right.rootSidebarOrder)
        return left.rootSidebarOrder === null ? -1 : 1
      return right.updatedAt - left.updatedAt || left.id.localeCompare(right.id)
    })
}
export function createInitialState(): ChatState {
  return { folders: [], sessions: [], activeSessionId: null }
}
export function createEmptyFolderInChatState(
  state: ChatState,
  options: { readonly title: string }
): { state: ChatState; folder: ChatFolder } {
  const folder = createFolder({ title: options.title })
  return { folder, state: { ...state, folders: [folder, ...state.folders] } }
}
export function updateSession(
  state: ChatState,
  id: string,
  update: (session: ChatSession) => ChatSession
): ChatState {
  return {
    ...state,
    sessions: state.sessions.map((session) => (session.id === id ? update(session) : session)),
  }
}
export function reorderSidebarFolders(state: ChatState, ids: readonly string[]): ChatState {
  const order = new Map(ids.map((id, index) => [id, index]))
  return {
    ...state,
    folders: state.folders.map((folder) =>
      order.has(folder.id) ? { ...folder, sidebarOrder: order.get(folder.id)! } : folder
    ),
  }
}
export function setSidebarFolderPinned(state: ChatState, id: string, isPinned: boolean): ChatState {
  return {
    ...state,
    folders: state.folders.map((folder) => (folder.id === id ? { ...folder, isPinned } : folder)),
  }
}
export function setSidebarFolderMemberPinned(
  state: ChatState,
  id: string,
  isMemberPinned: boolean
): ChatState {
  return updateSession(state, id, (session) => ({ ...session, isMemberPinned }))
}
export interface SidebarFolderMemberMoveRequest {
  memberSessionId: string
  targetFolderId: Nullable<string>
  targetMemberSessionId?: LooseOptional<string>
  placement?: 'before' | 'after' | 'inside'
}
export function moveSidebarFolderMember(
  state: ChatState,
  request: SidebarFolderMemberMoveRequest
): ChatState {
  const session = state.sessions.find((entry) => entry.id === request.memberSessionId)
  if (!session || isPresent(session.archivedAt)) return state
  const destination = request.targetFolderId
  const target = destination ? state.folders.find((folder) => folder.id === destination) : null
  if (destination && (!target || isPresent(target.archivedAt))) return state
  const targetId = request.targetMemberSessionId
  if (
    targetId &&
    (targetId === session.id ||
      !state.sessions.some(
        (entry) =>
          entry.id === targetId && entry.folderId === destination && !isPresent(entry.archivedAt)
      ))
  )
    return state
  if (!destination && !targetId && session.folderId === null) return state

  const rootOrder = new Map<string, number>()
  const insertionIndex = (ids: readonly string[]): number => {
    const index = targetId ? ids.indexOf(targetId) : -1
    return index < 0 ? ids.length : index + (request.placement === 'after' ? 1 : 0)
  }
  if (!destination) {
    const ids = listRootSidebarSessions(state.sessions)
      .filter((entry) => entry.id !== session.id)
      .map((entry) => entry.id)
    ids.splice(insertionIndex(ids), 0, session.id)
    ids.forEach((id, index) => rootOrder.set(id, index))
  }
  const folders = state.folders.map((folder) => {
    if (folder.id !== session.folderId && folder.id !== destination) return folder
    const ids = folder.memberSessionIds.filter((id) => id !== session.id)
    if (folder.id === destination) ids.splice(insertionIndex(ids), 0, session.id)
    return { ...folder, memberSessionIds: ids, updatedAt: Date.now() }
  })
  return {
    ...state,
    folders,
    sessions: state.sessions.map((entry) => {
      const order = rootOrder.get(entry.id)
      if (entry.id === session.id)
        return { ...entry, folderId: destination, rootSidebarOrder: order ?? null }
      return order !== undefined && order !== entry.rootSidebarOrder
        ? { ...entry, rootSidebarOrder: order }
        : entry
    }),
  }
}
export function deleteFolderFromChatState(state: ChatState, id: string): ChatState {
  const sessions = state.sessions.filter((session) => session.folderId !== id)
  return {
    ...state,
    folders: state.folders.filter((folder) => folder.id !== id),
    sessions,
    activeSessionId: sessions.some((session) => session.id === state.activeSessionId)
      ? state.activeSessionId
      : null,
  }
}
export function archiveFolderInChatState(
  state: ChatState,
  id: string,
  archivedAt = Date.now()
): ChatState {
  return {
    ...state,
    folders: state.folders.map((folder) =>
      folder.id === id ? { ...folder, archivedAt, updatedAt: archivedAt } : folder
    ),
    activeSessionId:
      state.sessions.find((session) => session.id === state.activeSessionId)?.folderId === id
        ? null
        : state.activeSessionId,
  }
}
export function unarchiveFolderInChatState(state: ChatState, id: string): ChatState {
  return {
    ...state,
    folders: state.folders.map((folder) =>
      folder.id === id ? { ...folder, archivedAt: null, updatedAt: Date.now() } : folder
    ),
  }
}
export function archiveFolderMemberInChatState(
  state: ChatState,
  id: string,
  archivedAt = Date.now()
): ChatState {
  const session = state.sessions.find((entry) => entry.id === id)
  if (!session || isPresent(session.archivedAt)) return state
  return {
    ...updateSession(state, id, (entry) => ({ ...entry, archivedAt, updatedAt: archivedAt })),
    activeSessionId: state.activeSessionId === id ? null : state.activeSessionId,
  }
}
export function unarchiveFolderMemberInChatState(state: ChatState, id: string): ChatState {
  const session = state.sessions.find((entry) => entry.id === id)
  if (!session || !isPresent(session.archivedAt)) return state
  return updateSession(state, id, (entry) => ({
    ...entry,
    archivedAt: null,
    updatedAt: Date.now(),
  }))
}
/** 单独恢复已归档文件夹里的会话：移到根层，其余会话与文件夹保持原样。 */
export function restoreSingleMemberFromArchivedFolderInChatState(
  state: ChatState,
  id: string
): ChatState {
  const session = state.sessions.find((entry) => entry.id === id)
  const folder = state.folders.find((entry) => entry.id === session?.folderId)
  if (!session || !folder || !isPresent(folder.archivedAt)) return state
  return {
    ...state,
    folders: state.folders.map((entry) =>
      entry.id === folder.id
        ? { ...entry, memberSessionIds: entry.memberSessionIds.filter((member) => member !== id) }
        : entry
    ),
    sessions: state.sessions.map((entry) =>
      entry.id === id
        ? { ...entry, folderId: null, archivedAt: null, updatedAt: Date.now() }
        : entry
    ),
  }
}
export function deleteFolderMemberFromChatState(state: ChatState, id: string): ChatState {
  return {
    ...state,
    sessions: state.sessions.filter((session) => session.id !== id),
    folders: state.folders.map((folder) =>
      folder.memberSessionIds.includes(id)
        ? { ...folder, memberSessionIds: folder.memberSessionIds.filter((member) => member !== id) }
        : folder
    ),
    activeSessionId: state.activeSessionId === id ? null : state.activeSessionId,
  }
}
export function selectFolderMemberSession(state: ChatState, id: string): ChatState {
  if (state.activeSessionId === id || !getSelectedChatSession({ ...state, activeSessionId: id }))
    return state
  return { ...state, activeSessionId: id }
}
