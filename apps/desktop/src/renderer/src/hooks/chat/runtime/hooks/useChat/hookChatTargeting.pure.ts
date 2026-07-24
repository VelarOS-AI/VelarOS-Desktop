import type { ChatFolder, ChatState } from '@hooks/chat/runtime/models/chatTypes'

import { getChatFolderSurfaceActiveKey } from '../../../state/session/chatSessionState'

interface HookCreationFolderTarget {
  folderId?: LooseOptional<string>
}

/** 找到 hook 新成员应加入的 folder（只按显式 folderId 命中）。 */
export function resolveHookCreationFolder(
  state: ChatState,
  target: HookCreationFolderTarget
): ChatFolder | undefined {
  const folderId = target.folderId?.trim()
  return folderId ? state.folders.find((folder) => folder.id === folderId) : undefined
}

/** 激活 hook 命中的 folder；遗留 scoped folder 不得覆盖普通聊天页 activeFolderId（只读兼容）。 */
export function activateHookTargetFolder(
  state: ChatState,
  folder: Pick<ChatFolder, 'id' | 'surfaceScope'>
): ChatState {
  if (!folder.surfaceScope)
    return state.activeFolderId === folder.id ? state : { ...state, activeFolderId: folder.id }

  const surfaceKey = getChatFolderSurfaceActiveKey(folder.surfaceScope)
  if (state.surfaceActiveFolderIds?.[surfaceKey] === folder.id) return state

  return {
    ...state,
    surfaceActiveFolderIds: {
      ...(state.surfaceActiveFolderIds ?? {}),
      [surfaceKey]: folder.id,
    },
  }
}
