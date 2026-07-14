import type { ChatFolder, ChatState } from '@hooks/chat/runtime/models/chatTypes'

import { getChatFolderSurfaceActiveKey } from '../../../state/session/chatSessionState'

interface HookCreationFolderTarget {
  folderId?: LooseOptional<string>
  workbenchProjectRoot?: LooseOptional<string>
}

function isWorkbenchProjectFolder(folder: ChatFolder, projectRoot: string): boolean {
  return (
    folder.kind === 'chat' &&
    folder.surfaceScope?.surface === 'workbench' &&
    folder.surfaceScope.projectRoot === projectRoot
  )
}

/** 找到 hook 新成员应加入的 folder；Workbench 目标只允许命中同项目的 scoped folder。 */
export function resolveHookCreationFolder(
  state: ChatState,
  target: HookCreationFolderTarget
): ChatFolder | undefined {
  const folderId = target.folderId?.trim()
  const requestedFolder = folderId
    ? state.folders.find((folder) => folder.id === folderId)
    : undefined
  const projectRoot = target.workbenchProjectRoot?.trim()

  if (!projectRoot) return requestedFolder
  if (requestedFolder && isWorkbenchProjectFolder(requestedFolder, projectRoot))
    return requestedFolder

  let latest: ChatFolder | undefined
  for (const folder of state.folders) {
    if (!isWorkbenchProjectFolder(folder, projectRoot)) continue
    if (!latest || folder.updatedAt > latest.updatedAt) latest = folder
  }
  return latest
}

/** 激活 hook 命中的 folder；scoped Workbench folder 不得覆盖普通聊天页 activeFolderId。 */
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
