import { useCallback, useState } from 'react'

interface UseSidebarSessionStateOptions {
  renameSession: (sessionId: string, title: string) => boolean
  canRenameSession?: (sessionId: string) => boolean
}

export interface UseSidebarSessionStateReturn {
  editingSessionId?: string
  editingItemId?: string
  editingTitle: string
  setEditingTitle: (title: string) => void
  beginRename: (sessionId: string, itemId: string, title: string) => void
  commitRename: () => void
  cancelRename: () => void
}

export function useSidebarSessionState({
  canRenameSession,
  renameSession,
}: UseSidebarSessionStateOptions): UseSidebarSessionStateReturn {
  const [editingSessionId, setEditingSessionId] = useState<string>()
  const [editingItemId, setEditingItemId] = useState<string>()
  const [editingTitle, setEditingTitle] = useState('')

  const clearEditingState = useCallback((): void => {
    setEditingSessionId(undefined)
    setEditingItemId(undefined)
    setEditingTitle('')
  }, [])

  const beginRename = useCallback(
    (sessionId: string, itemId: string, title: string): void => {
      if (canRenameSession && !canRenameSession(sessionId)) return

      setEditingSessionId(sessionId)
      setEditingItemId(itemId)
      setEditingTitle(title)
    },
    [canRenameSession]
  )

  const commitRename = useCallback((): void => {
    if (!editingSessionId) return

    // 应用重命名（无效/失败时保留原标题），但无论成败都要退出编辑态——
    // 否则失焦/失败会把输入框「卡住」无法退出。
    if (!canRenameSession || canRenameSession(editingSessionId)) {
      renameSession(editingSessionId, editingTitle)
    }

    clearEditingState()
  }, [canRenameSession, clearEditingState, editingSessionId, editingTitle, renameSession])

  const cancelRename = clearEditingState

  return {
    editingSessionId,
    editingItemId,
    editingTitle,
    setEditingTitle,
    beginRename,
    commitRename,
    cancelRename,
  }
}
