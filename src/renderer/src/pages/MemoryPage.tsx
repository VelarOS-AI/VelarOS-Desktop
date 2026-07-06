import { type ReactElement, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useChatStore } from '@hooks/chat/runtime/models/chatStore'
import { MemoryPagePresentation, useMemoryPageModel } from '@/features/memory'

export default function MemoryPage(): ReactElement {
  // 记忆页按文件夹聚合：优先 ?folder=<id>（侧边栏记忆入口带过来），否则当前活跃文件夹。
  // 只显示该文件夹成员会话产出 + 全局类型的记忆。
  const [searchParams] = useSearchParams()
  const folderParam = searchParams.get('folder')

  const folderSessionKey = useChatStore((state) => {
    const targetFolderId = folderParam ?? state.chat.activeFolderId
    const folder = state.chat.folders.find((item) => item.id === targetFolderId)
    return (folder?.memberSessionIds ?? []).join(',')
  })
  const folderSessionIds = useMemo(
    () => (folderSessionKey ? folderSessionKey.split(',') : []),
    [folderSessionKey]
  )

  const model = useMemoryPageModel(folderSessionIds)
  return <MemoryPagePresentation {...model} />
}
