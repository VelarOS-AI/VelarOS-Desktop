import { useCallback, useEffect, useRef, useState } from 'react'

interface UseWorkspaceControlMenuReturn {
  open: boolean
  setOpen: (open: boolean) => void
  openMenu: () => void
  scheduleClose: () => void
}

export function useWorkspaceControlMenu(): UseWorkspaceControlMenuReturn {
  const [open, setOpen] = useState(false)
  const closeTimerRef = useRef<number | undefined>(undefined)

  const clearCloseTimer = useCallback((): void => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = undefined
    }
  }, [])

  const openMenu = useCallback((): void => {
    clearCloseTimer()
    setOpen(true)
  }, [clearCloseTimer])

  const scheduleClose = useCallback((): void => {
    clearCloseTimer()
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false)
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
    open,
    setOpen,
    openMenu,
    scheduleClose,
  }
}
