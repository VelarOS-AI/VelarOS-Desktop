import { type ReactElement, useMemo } from 'react'

import { useChatStore } from '@hooks/chat/runtime/models/chatStore'

import { useMemoryPageModel } from './hooks/useMemoryPageModel'
import { MemoryPagePresentation } from './MemoryPagePresentation'

/**
 * 会话记忆视图：只渲染当前 folder 内真实聊天成员沉淀的记忆。
 * `kind='memory'` 是承载这个视图的虚拟成员，本身不会产生记忆，不能用它的 id 过滤。
 */
export function FolderMemoryView(): ReactElement {
  const activeFolderId = useChatStore((state) => state.chat.activeFolderId)
  const activeFolder = useChatStore((state) =>
    state.chat.folders.find((folder) => folder.id === activeFolderId)
  )
  const sessions = useChatStore((state) => state.chat.sessions)
  const sourceSessionIds = useMemo(() => {
    if (!activeFolder) return []
    const memberIds = new Set(activeFolder.memberSessionIds)
    return sessions
      .filter(
        (session) =>
          memberIds.has(session.id) &&
          session.folderId === activeFolder.id &&
          session.kind !== 'memory'
      )
      .map((session) => session.id)
  }, [activeFolder, sessions])

  const model = useMemoryPageModel({
    sourceSessionIds,
    strictSessionScope: true,
  })
  return <MemoryPagePresentation {...model} />
}
