import { isPresent, toNullable } from '@velaros-ai/velaros/core'

import type { ChatFolder, ChatSession, ChatState } from '../../runtime/models/chatTypes'

import { getVisibleFolderMemberSessionIds } from './chatFolderArchiveState.pure'

/** 只读取显式选中的未归档对话，不替用户切到其他对话。 */
export function getSelectedChatFolder(state: ChatState): Nullable<ChatFolder> {
  return toNullable(
    state.folders.find(
      (folder) => folder.id === state.activeFolderId && !isPresent(folder.archivedAt)
    )
  )
}

/** 当前对话的可见成员；失效的成员选择只在该对话内恢复。 */
export function getSelectedChatSession(state: ChatState): Nullable<ChatSession> {
  const folder = getSelectedChatFolder(state)
  if (!folder) return null

  const visible = new Set(getVisibleFolderMemberSessionIds(folder))
  return toNullable(
    state.sessions.find(
      (session) =>
        session.folderId === folder.id &&
        session.id === folder.activeMemberSessionId &&
        visible.has(session.id)
    ) ?? state.sessions.find((session) => session.folderId === folder.id && visible.has(session.id))
  )
}
