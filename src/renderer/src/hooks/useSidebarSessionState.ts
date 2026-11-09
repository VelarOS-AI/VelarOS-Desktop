import { useCallback, useState } from 'react'

interface UseSidebarSessionStateOptions {
  renameSession: (sessionId: string, title: string) => boolean
  canRenameSession: (sessionId: string) => boolean
}

interface SidebarSessionEditing {
  sessionId: string
  itemId: string
  title: string
}

interface UseSidebarSessionStateReturn {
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
  const [editing, setEditing] = useState<Nullable<SidebarSessionEditing>>(null)

  const cancelRename = useCallback((): void => {
    setEditing(null)
  }, [])

  const setEditingTitle = useCallback((title: string): void => {
    setEditing((current) => (current ? { ...current, title } : current))
  }, [])

  const beginRename = useCallback(
    (sessionId: string, itemId: string, title: string): void => {
      if (!canRenameSession(sessionId)) return

      setEditing({ sessionId, itemId, title })
    },
    [canRenameSession]
  )

  const commitRename = useCallback((): void => {
    if (!editing) return

    // 应用重命名（无效/失败时保留原标题），但无论成败都要退出编辑态——
    // 否则失焦/失败会把输入框「卡住」无法退出。
    if (canRenameSession(editing.sessionId)) {
      renameSession(editing.sessionId, editing.title)
    }

    setEditing(null)
  }, [canRenameSession, editing, renameSession])

  return {
    editingSessionId: editing?.sessionId,
    editingItemId: editing?.itemId,
    editingTitle: editing?.title ?? '',
    setEditingTitle,
    beginRename,
    commitRename,
    cancelRename,
  }
}
