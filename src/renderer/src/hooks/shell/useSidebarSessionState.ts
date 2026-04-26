import { useCallback, useEffect, useRef, useState } from 'react'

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
  const closeTimerRef = useRef<number | undefined>(undefined)

  const clearCloseTimer = useCallback((): void => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = undefined
    }
  }, [])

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
      clearCloseTimer()
      setOpenMenuSessionId(sessionId)
    },
    [clearCloseTimer]
  )

  const closeMenu = useCallback((): void => {
    clearCloseTimer()
    setOpenMenuSessionId(undefined)
  }, [clearCloseTimer])

  const scheduleCloseMenu = useCallback((): void => {
    clearCloseTimer()
    closeTimerRef.current = window.setTimeout(() => {
      setOpenMenuSessionId(undefined)
      closeTimerRef.current = undefined
    }, 140)
  }, [clearCloseTimer])

  useEffect(
    () => () => {
      clearCloseTimer()
    },
    [clearCloseTimer]
  )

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
