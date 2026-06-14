import { useState } from 'react'

import type { ComposerSubmenuId } from '@components/chat/composer/chatInputTypes'
import { useMemoizedFn } from '@hooks/generic'

export interface UseComposerAddMenuStateResult {
  composerMenuOpen: boolean
  composerSubmenuId: Nullable<ComposerSubmenuId>
  setComposerMenuOpenState: (open: boolean) => void
  closeComposerSubmenus: () => void
  handleComposerActiveSubmenuChange: (submenuId: Nullable<string>) => void
}

export function useComposerAddMenuState(): UseComposerAddMenuStateResult {
  const [composerMenuOpen, setComposerMenuOpen] = useState(false)
  const [composerSubmenuId, setComposerSubmenuId] = useState<Nullable<ComposerSubmenuId>>(null)

  const closeComposerSubmenus = useMemoizedFn((): void => {
    setComposerSubmenuId(null)
  })

  const setComposerMenuOpenState = useMemoizedFn((open: boolean): void => {
    if (!open) {
      closeComposerSubmenus()
    }
    setComposerMenuOpen(open)
  })

  const handleComposerActiveSubmenuChange = useMemoizedFn((submenuId: Nullable<string>): void => {
    const nextSubmenuId: Nullable<ComposerSubmenuId> =
      submenuId === 'quick-prompts' ||
      submenuId === 'plugins' ||
      submenuId === 'skills'
        ? submenuId
        : null

    setComposerSubmenuId(nextSubmenuId)
  })

  return {
    composerMenuOpen,
    composerSubmenuId,
    setComposerMenuOpenState,
    closeComposerSubmenus,
    handleComposerActiveSubmenuChange,
  }
}
