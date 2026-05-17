import { Result } from '@shared/result'
import type { UseDevConsoleSelfIterationPromotionActionsInput } from '@/features/devConsole/hooks/useDevConsoleSelfIterationPromotionActions.types'
import {
  clearSelfIterationHostRestartRequest,
  saveSelfIterationHostRestartRequest,
  type SelfIterationHostRestartRequest,
} from '@/features/devConsole/selfIteration/selfIterationHostRestart'
import { rendererIpc } from '@/ipc'

export function buildSelfIterationHostRestartRelaunchReason(
  request: SelfIterationHostRestartRequest
): string {
  return `Self-iteration host restart for ${request.runId}: ${request.reason}`
}

export async function executeApproveHostRestartRequest(
  input: Pick<
    UseDevConsoleSelfIterationPromotionActionsInput,
    'hostRestartRequest' | 'mergeDevConsole'
  >
): Promise<void> {
  const { hostRestartRequest, mergeDevConsole } = input
  if (!hostRestartRequest) {
    return
  }

  const request = hostRestartRequest
  mergeDevConsole({ isRestartingSelf: true })
  await rendererIpc.selfIteration.appendSelfIterationEvent({
      runId: request.runId,
      kind: 'resume',
      title: 'Control app restart approved',
      summary: request.reason,
      payload: {
        promotion: request.promotion,
        changedFiles: request.changedFiles,
      },
    })
    .catch(() => null)
  clearSelfIterationHostRestartRequest()
  mergeDevConsole({ hostRestartRequest: null })

  Result.unwrap(
    await rendererIpc.selfIteration.relaunchApp({
      reason: buildSelfIterationHostRestartRelaunchReason(request),
    })
  )
}

export function restoreHostRestartRequestAfterApproveFailure(
  mergeDevConsole: UseDevConsoleSelfIterationPromotionActionsInput['mergeDevConsole'],
  request: SelfIterationHostRestartRequest
): void {
  saveSelfIterationHostRestartRequest(request)
  mergeDevConsole({ hostRestartRequest: request })
  mergeDevConsole({ isRestartingSelf: false })
}
