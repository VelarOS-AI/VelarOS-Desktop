import { useCallback, useState } from 'react'

import { useEventListener } from '@hooks/generic'

interface UseSidebarSessionStateOptions {
  renameSession: (sessionId: string, title: string) => boolean
}

interface UseSidebarSessionStateReturn {
  editingSessionId?: string
  editingTitle: string
  openMenuSessionId?: string
  setEditingTitle: (title: string) => void
  beginRename: (sessionId: string, title: string) => void
  commitRename: () => void
  cancelRename: () => void
  toggleMenu: (sessionId: string) => void
  closeMenu: () => void
}

export const SidebarSessionMenuRootAttribute = 'data-sidebar-session-menu-root'

export function useSidebarSessionState({
  renameSession,
}: UseSidebarSessionStateOptions): UseSidebarSessionStateReturn {
  const [editingSessionId, setEditingSessionId] = useState<string>()
  const [editingTitle, setEditingTitle] = useState('')
  const [openMenuSessionId, setOpenMenuSessionId] = useState<string>()

  const beginRename = useCallback((sessionId: string, title: string): void => {
    setEditingSessionId(sessionId)
    setEditingTitle(title)
  }, [])

  const commitRename = useCallback((): void => {
    if (!editingSessionId) {
      return
    }

    if (!renameSession(editingSessionId, editingTitle)) {
      return
    }

    setEditingSessionId(undefined)
    setEditingTitle('')
  }, [editingSessionId, editingTitle, renameSession])

  const cancelRename = useCallback((): void => {
    setEditingSessionId(undefined)
    setEditingTitle('')
  }, [])

  const toggleMenu = useCallback((sessionId: string): void => {
    setOpenMenuSessionId((currentSessionId) =>
      optionalWhen(!(currentSessionId === sessionId), sessionId)
    )
  }, [])

  const closeMenu = useCallback((): void => {
    setOpenMenuSessionId(undefined)
  }, [])

  const handleDocumentPointerDown = useCallback(
    (event: PointerEvent): void => {
      if (!openMenuSessionId) {
        return
      }

      const target = event.target
      if (!(target instanceof Element)) {
        closeMenu()
        return
      }

      if (target.closest(`[${SidebarSessionMenuRootAttribute}]`)) {
        return
      }

      closeMenu()
    },
    [closeMenu, openMenuSessionId]
  )

  useEventListener('pointerdown', handleDocumentPointerDown, {
    capture: true,
    enable: !!openMenuSessionId,
    target: (): Document => document,
  })

  return {
    editingSessionId,
    editingTitle,
    openMenuSessionId,
    setEditingTitle,
    beginRename,
    commitRename,
    cancelRename,
    toggleMenu,
    closeMenu,
  }
}
