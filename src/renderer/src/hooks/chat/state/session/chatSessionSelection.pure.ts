import { isPresent, toNullable } from '@velaros-ai/velaros/core'

import type { ChatFolder, ChatSession, ChatState } from '../../runtime/models/chatTypes'

import { isFolderMemberArchived } from './chatFolderArchiveState.pure'

/** 文件夹只是当前会话的可选组织归属。 */
export function getSelectedChatFolder(state: ChatState): Nullable<ChatFolder> {
  const session = getSelectedChatSession(state)
  return toNullable(state.folders.find((folder) => folder.id === session?.folderId))
}

/** 当前对话的可见成员；失效的成员选择只在该对话内恢复。 */
export function getSelectedChatSession(state: ChatState): Nullable<ChatSession> {
  const session = state.sessions.find((entry) => entry.id === state.activeSessionId)
  if (!session || isPresent(session.archivedAt)) return null
  if (session.folderId === null) return session
  const folder = state.folders.find((entry) => entry.id === session.folderId)
  if (
    !folder ||
    isPresent(folder.archivedAt) ||
    !folder.memberSessionIds.includes(session.id) ||
    isFolderMemberArchived(folder, session.id)
  )
    return null
  return session
}
