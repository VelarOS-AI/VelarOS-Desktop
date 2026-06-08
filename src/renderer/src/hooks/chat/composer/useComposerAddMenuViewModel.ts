import { useEffect, useState } from 'react'

import type { SessionPermissionApprovalMode } from '@velaros/core/types'
import type { MessageKey } from '@/i18n'

export interface ComposerAddMenuPermissionOption {
  value: SessionPermissionApprovalMode
  label: string
  title: string
}

export interface UseComposerAddMenuViewModelOptions {
  permissionApprovalMode: SessionPermissionApprovalMode
  updatePermissionApprovalMode: (mode: SessionPermissionApprovalMode) => void
  activeSubmenuId: Nullable<string>
  menuOpen: boolean
  t: (key: MessageKey, params?: Record<string, string | number>) => string
}

export interface UseComposerAddMenuViewModelResult {
  fullAccessConfirmOpen: boolean
  setFullAccessConfirmOpen: (open: boolean) => void
  browserControlDetailOpen: boolean
  setBrowserControlDetailOpen: (open: boolean) => void
  permissionOptions: ComposerAddMenuPermissionOption[]
  handlePermissionSelect: (mode: SessionPermissionApprovalMode, closeMenu: () => void) => void
  confirmFullAccess: () => void
}

export function useComposerAddMenuViewModel({
  permissionApprovalMode,
  updatePermissionApprovalMode,
  activeSubmenuId,
  menuOpen,
  t,
}: UseComposerAddMenuViewModelOptions): UseComposerAddMenuViewModelResult {
  const [fullAccessConfirmOpen, setFullAccessConfirmOpen] = useState(false)
  const [browserControlDetailOpen, setBrowserControlDetailOpen] = useState(false)
  const permissionOptions = [
    {
      value: 'low-risk' as const,
      label: t('chat.composerPermissionLowRisk'),
      title: t('chat.composerPermissionLowRiskHint'),
    },
    {
      value: 'full-access' as const,
      label: t('chat.composerPermissionFullAccess'),
      title: t('chat.composerPermissionFullAccessHint'),
    },
  ] satisfies ComposerAddMenuPermissionOption[]

  function handlePermissionSelect(
    mode: SessionPermissionApprovalMode,
    closeMenu: () => void
  ): void {
    if (mode === permissionApprovalMode) {
      closeMenu()
      return
    }

    if (mode === 'full-access') {
      closeMenu()
      setFullAccessConfirmOpen(true)
      return
    }

    updatePermissionApprovalMode(mode)
    closeMenu()
  }

  function confirmFullAccess(): void {
    updatePermissionApprovalMode('full-access')
    setFullAccessConfirmOpen(false)
  }

  useEffect(() => {
    if (!menuOpen || activeSubmenuId !== 'plugins') {
      setBrowserControlDetailOpen(false)
    }
  }, [activeSubmenuId, menuOpen])

  return {
    fullAccessConfirmOpen,
    setFullAccessConfirmOpen,
    browserControlDetailOpen,
    setBrowserControlDetailOpen,
    permissionOptions,
    handlePermissionSelect,
    confirmFullAccess,
  }
}
