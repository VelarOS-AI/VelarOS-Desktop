import { type RefObject, useEffect, useRef, useState } from 'react'

import { useTimerScope } from '@hooks/generic'

export interface UseMemorySectionSearchPopoverReturn {
  open: boolean
  setOpen: (open: boolean) => void
  panelRef: RefObject<Nullable<HTMLDivElement>>
}

export function useMemorySectionSearchPopover(): UseMemorySectionSearchPopoverReturn {
  const [open, setOpen] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const timers = useTimerScope('useMemorySectionSearchPopover')

  useEffect(() => {
    if (!open) {
      return
    }
    const frame = timers.nextFrame(() => {
      panelRef.current?.querySelector<HTMLInputElement>('input[data-slot="input"]')?.focus()
    })
    return () => {
      frame.cancel()
    }
  }, [open, timers])

  return { open, setOpen, panelRef }
}
