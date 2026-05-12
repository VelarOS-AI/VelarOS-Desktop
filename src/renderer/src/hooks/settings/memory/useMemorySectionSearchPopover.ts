import { useEffect, useRef, useState, type RefObject } from 'react'

export interface UseMemorySectionSearchPopoverReturn {
  open: boolean
  setOpen: (open: boolean) => void
  panelRef: RefObject<HTMLDivElement | null>
}

export function useMemorySectionSearchPopover(): UseMemorySectionSearchPopoverReturn {
  const [open, setOpen] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) {
      return
    }
    const id = window.requestAnimationFrame(() => {
      panelRef.current?.querySelector<HTMLInputElement>('input[data-slot="input"]')?.focus()
    })
    return () => window.cancelAnimationFrame(id)
  }, [open])

  return { open, setOpen, panelRef }
}
