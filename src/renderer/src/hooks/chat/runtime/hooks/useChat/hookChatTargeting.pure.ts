import type { ChatFolder, ChatState } from '@/hooks/chat/runtime/models/chatTypes'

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

/** 激活 hook 命中的 folder（等价用户在侧边栏点它）。 */
export function activateHookTargetFolder(
  state: ChatState,
  folder: Pick<ChatFolder, 'id'>
): ChatState {
  return state.activeFolderId === folder.id ? state : { ...state, activeFolderId: folder.id }
}
