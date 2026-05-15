import { useCallback, useMemo } from 'react'

import type { CodingOrchestratorMode } from '@shared/types'

interface UseComposerOrchestratorModeOptions {
  orchestratorMode: CodingOrchestratorMode
  canUseOrchestrator: boolean
  onOrchestratorModeChange?: (mode: CodingOrchestratorMode) => void
}

interface UseComposerOrchestratorModeResult {
  isOrchestratorModeActive: boolean
  updateOrchestratorMode: (enabled: boolean) => void
  hasOrchestratorControl: boolean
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
      if (!onOrchestratorModeChange || !canUseOrchestrator) {
        return
      }

      onOrchestratorModeChange(enabled ? 'on' : 'off')
    },
    [canUseOrchestrator, onOrchestratorModeChange],
  )

  return {
    isOrchestratorModeActive,
    updateOrchestratorMode,
    hasOrchestratorControl: !!onOrchestratorModeChange,
  }
}
