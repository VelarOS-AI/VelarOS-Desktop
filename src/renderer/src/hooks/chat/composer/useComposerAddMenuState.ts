import { useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'

import type { ComposerSubmenuId } from '@components/chat/composer/chatInputTypes'
import { useMemoizedFn } from '@hooks/generic'

export interface UseComposerAddMenuStateResult {
  composerMenuOpen: boolean
  composerSubmenuId: ComposerSubmenuId | null
  composerOfficeDetailOpen: boolean
  setComposerOfficeDetailOpen: Dispatch<SetStateAction<boolean>>
  setComposerMenuOpenState: (open: boolean) => void
  closeComposerSubmenus: () => void
  handleComposerActiveSubmenuChange: (submenuId: string | null) => void
}

export function useComposerAddMenuState(): UseComposerAddMenuStateResult {
  const [composerMenuOpen, setComposerMenuOpen] = useState(false)
  const [composerSubmenuId, setComposerSubmenuId] = useState<ComposerSubmenuId | null>(null)
  const [composerOfficeDetailOpen, setComposerOfficeDetailOpen] = useState(false)

  const closeComposerSubmenus = useMemoizedFn((): void => {
    setComposerSubmenuId(null)
    setComposerOfficeDetailOpen(false)
  })

  const setComposerMenuOpenState = useMemoizedFn((open: boolean): void => {
    if (!open) {
      closeComposerSubmenus()
    }
    setComposerMenuOpen(open)
  })

  const handleComposerActiveSubmenuChange = useMemoizedFn((submenuId: string | null): void => {
    const nextSubmenuId: ComposerSubmenuId | null =
      submenuId === 'plugins' || submenuId === 'skills' || submenuId === 'tests' ? submenuId : null

    setComposerSubmenuId(nextSubmenuId)

    if (nextSubmenuId !== 'plugins') {
      setComposerOfficeDetailOpen(false)
    }
  })

  return {
    composerMenuOpen,
    composerSubmenuId,
    composerOfficeDetailOpen,
    setComposerOfficeDetailOpen,
    setComposerMenuOpenState,
    closeComposerSubmenus,
    handleComposerActiveSubmenuChange,
  }
}
