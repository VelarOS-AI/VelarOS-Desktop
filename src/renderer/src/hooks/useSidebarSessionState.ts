import { useCallback, useState } from 'react'

import { useDebounceFn, useUnmount } from '@hooks/generic'

interface UseSidebarSessionStateOptions {
  renameSession: (sessionId: string, title: string) => void
}

interface UseSidebarSessionStateReturn {
  editingSessionId?: string
  editingTitle: string
  openMenuSessionId?: string
  setEditingTitle: (title: string) => void
  beginRename: (sessionId: string, title: string) => void
  commitRename: () => void
  cancelRename: () => void
  openMenu: (sessionId: string) => void
  closeMenu: () => void
  scheduleCloseMenu: () => void
}

export function useSidebarSessionState({
  renameSession,
}: UseSidebarSessionStateOptions): UseSidebarSessionStateReturn {
  const [editingSessionId, setEditingSessionId] = useState<string>()
  const [editingTitle, setEditingTitle] = useState('')
  const [openMenuSessionId, setOpenMenuSessionId] = useState<string>()

  const { run: debouncedHideMenu, cancel: cancelDebouncedHideMenu } = useDebounceFn(
    () => setOpenMenuSessionId(undefined),
    { wait: 140 }
  )

  useUnmount(cancelDebouncedHideMenu)

  const beginRename = useCallback((sessionId: string, title: string): void => {
    setEditingSessionId(sessionId)
    setEditingTitle(title)
  }, [])

  const commitRename = useCallback((): void => {
    if (!editingSessionId) {
      return
    }

    renameSession(editingSessionId, editingTitle)
    setEditingSessionId(undefined)
    setEditingTitle('')
  }, [editingSessionId, editingTitle, renameSession])

  const cancelRename = useCallback((): void => {
    setEditingSessionId(undefined)
    setEditingTitle('')
  }, [])

  const openMenu = useCallback(
    (sessionId: string): void => {
      cancelDebouncedHideMenu()
      setOpenMenuSessionId(sessionId)
    },
    [cancelDebouncedHideMenu]
  )

  const closeMenu = useCallback((): void => {
    cancelDebouncedHideMenu()
    setOpenMenuSessionId(undefined)
  }, [cancelDebouncedHideMenu])

  const scheduleCloseMenu = useCallback((): void => {
    debouncedHideMenu()
  }, [debouncedHideMenu])

  return {
    editingSessionId,
    editingTitle,
    openMenuSessionId,
    setEditingTitle,
    beginRename,
    commitRename,
    cancelRename,
    openMenu,
    closeMenu,
    scheduleCloseMenu,
  }
}
