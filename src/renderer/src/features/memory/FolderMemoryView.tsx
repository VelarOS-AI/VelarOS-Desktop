import { type ReactElement, useMemo } from 'react'

import { useChatStore } from '@hooks/chat/runtime/models/chatStore'

import { useMemoryPageModel } from './hooks/useMemoryPageModel'
import { MemoryPagePresentation } from './MemoryPagePresentation'

/**
 * 会话记忆视图：渲染当前活跃文件夹的记忆页（按其成员会话产出 + 全局类型聚合）。
 * 作为记忆成员（kind='memory'）选中时的主内容，复用记忆页展示。
 */
export function FolderMemoryView(): ReactElement {
  const folderSessionKey = useChatStore((state) => {
    const folder = state.chat.folders.find((item) => item.id === state.chat.activeFolderId)
    return (folder?.memberSessionIds ?? []).join(',')
  })
  const folderSessionIds = useMemo(
    () => (folderSessionKey ? folderSessionKey.split(',') : []),
    [folderSessionKey]
  )

  const model = useMemoryPageModel(folderSessionIds)
  return <MemoryPagePresentation {...model} />
}
