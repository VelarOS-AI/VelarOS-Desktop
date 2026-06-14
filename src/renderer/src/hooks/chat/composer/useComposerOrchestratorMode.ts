import { useCallback, useMemo } from 'react'

import type { CodingOrchestratorMode } from '@velaros/core/types'

interface UseComposerOrchestratorModeOptions {
  orchestratorMode: CodingOrchestratorMode
  canUseOrchestrator: boolean
  onOrchestratorModeChange?: (mode: CodingOrchestratorMode) => void
}

interface UseComposerOrchestratorModeResult {
  isOrchestratorModeActive: boolean
  updateOrchestratorMode: (enabled: boolean) => void
  orchestratorModeSelection: CodingOrchestratorMode
  updateOrchestratorModeSelection: (mode: CodingOrchestratorMode) => void
  hasOrchestratorControl: boolean
  canUseOrchestratorMode: boolean
}

export function useComposerOrchestratorMode({
  orchestratorMode,
  canUseOrchestrator,
  onOrchestratorModeChange,
}: UseComposerOrchestratorModeOptions): UseComposerOrchestratorModeResult {
  const isOrchestratorModeActive = useMemo(
    () => canUseOrchestrator && orchestratorMode === 'on',
    [canUseOrchestrator, orchestratorMode],
  )

  const updateOrchestratorMode = useCallback(
    (enabled: boolean): void => {
      if (!onOrchestratorModeChange || !canUseOrchestrator) return

      onOrchestratorModeChange(enabled ? 'on' : 'off')
    },
    [canUseOrchestrator, onOrchestratorModeChange],
  )
  const orchestratorModeSelection: CodingOrchestratorMode = canUseOrchestrator
    ? orchestratorMode
    : 'off'
  const updateOrchestratorModeSelection = useCallback(
    (mode: CodingOrchestratorMode): void => {
      if (!onOrchestratorModeChange || !canUseOrchestrator) return

      onOrchestratorModeChange(mode)
    },
    [canUseOrchestrator, onOrchestratorModeChange],
  )

  return {
    isOrchestratorModeActive,
    updateOrchestratorMode,
    orchestratorModeSelection,
    updateOrchestratorModeSelection,
    hasOrchestratorControl: !!onOrchestratorModeChange,
    canUseOrchestratorMode: canUseOrchestrator,
  }
}
