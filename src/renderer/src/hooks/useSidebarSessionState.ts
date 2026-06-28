import { useCallback, useState } from 'react'

import { useEventListener } from '@hooks/generic'

interface UseSidebarSessionStateOptions {
  renameSession: (sessionId: string, title: string) => boolean
}

export interface UseSidebarSessionStateReturn {
  editingSessionId?: string
  editingItemId?: string
  editingTitle: string
  openMenuItemId?: string
  setEditingTitle: (title: string) => void
  beginRename: (sessionId: string, itemId: string, title: string) => void
  commitRename: () => void
  cancelRename: () => void
  toggleMenu: (itemId: string) => void
  closeMenu: () => void
}

export const SidebarSessionMenuRootAttribute = 'data-sidebar-session-menu-root'

export function useSidebarSessionState({
  renameSession,
}: UseSidebarSessionStateOptions): UseSidebarSessionStateReturn {
  const [editingSessionId, setEditingSessionId] = useState<string>()
  const [editingItemId, setEditingItemId] = useState<string>()
  const [editingTitle, setEditingTitle] = useState('')
  const [openMenuItemId, setOpenMenuItemId] = useState<string>()

  const beginRename = useCallback((sessionId: string, itemId: string, title: string): void => {
    setEditingSessionId(sessionId)
    setEditingItemId(itemId)
    setEditingTitle(title)
  }, [])

  const commitRename = useCallback((): void => {
    if (!editingSessionId) return

    if (!renameSession(editingSessionId, editingTitle)) return

    setEditingSessionId(undefined)
    setEditingItemId(undefined)
    setEditingTitle('')
  }, [editingSessionId, editingTitle, renameSession])

  const cancelRename = useCallback((): void => {
    setEditingSessionId(undefined)
    setEditingItemId(undefined)
    setEditingTitle('')
  }, [])

  const toggleMenu = useCallback((itemId: string): void => {
    setOpenMenuItemId((currentItemId) => optionalWhen(!(currentItemId === itemId), itemId))
  }, [])

  const closeMenu = useCallback((): void => {
    setOpenMenuItemId(undefined)
  }, [])

  const handleDocumentPointerDown = useCallback(
    (event: PointerEvent): void => {
      if (!openMenuItemId) return

      const target = event.target
      if (!(target instanceof Element)) {
        closeMenu()
        return
      }

      if (target.closest(`[${SidebarSessionMenuRootAttribute}]`)) return

      closeMenu()
    },
    [closeMenu, openMenuItemId]
  )

  useEventListener('pointerdown', handleDocumentPointerDown, {
    capture: true,
    enable: !!openMenuItemId,
    target: (): Document => document,
  })

  return {
    editingSessionId,
    editingItemId,
    editingTitle,
    openMenuItemId,
    setEditingTitle,
    beginRename,
    commitRename,
    cancelRename,
    toggleMenu,
    closeMenu,
  }
}
