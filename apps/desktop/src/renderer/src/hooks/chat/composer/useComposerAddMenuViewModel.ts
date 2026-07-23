import { useEffect, useState } from 'react'

export interface UseComposerAddMenuViewModelOptions {
  activeSubmenuId: Nullable<string>
  menuOpen: boolean
}

export interface UseComposerAddMenuViewModelResult {
  browserControlDetailOpen: boolean
  setBrowserControlDetailOpen: (open: boolean) => void
}

export function useComposerAddMenuViewModel({
  activeSubmenuId,
  menuOpen,
}: UseComposerAddMenuViewModelOptions): UseComposerAddMenuViewModelResult {
  const [browserControlDetailOpen, setBrowserControlDetailOpen] = useState(false)

  useEffect(() => {
    if (!menuOpen || activeSubmenuId !== 'plugins') {
      setBrowserControlDetailOpen(false)
    }
  }, [activeSubmenuId, menuOpen])

  return {
    browserControlDetailOpen,
    setBrowserControlDetailOpen,
  }
}
