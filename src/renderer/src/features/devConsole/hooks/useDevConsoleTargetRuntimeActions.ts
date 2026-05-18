import { AppError } from '@shared/error'
import { useMemoizedFn } from '@hooks/generic'
import type { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import type { useDevConsoleLocalState } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import type { SelfIterationLedgerState } from '@/features/devConsole/hooks/useSelfIterationLedger'
import type { SelfIterationTargetState } from '@/features/devConsole/hooks/useSelfIterationTarget'

type MergeDevConsole = ReturnType<typeof useDevConsoleLocalState>[1]

type MessagingRefs = Pick<ReturnType<typeof useStableGlobalMessageTranslate>, 'messageLatest' | 'tLatest'>

export interface UseDevConsoleTargetRuntimeActionsInput extends MessagingRefs {
  targetIsLive: boolean
  mergeDevConsole: MergeDevConsole
  selfTarget: Pick<SelfIterationTargetState, 'stop'>
  selfIteration: Pick<SelfIterationLedgerState, 'appendEvent'>
}

export interface UseDevConsoleTargetRuntimeActionsResult {
  stopTargetAfterInterruption: (
    reason: string,
  ) => Promise<{ ok: boolean; skipped: boolean; message?: string }>
  handleStopTargetFromOverlay: () => Promise<void>
}

export function useDevConsoleTargetRuntimeActions(
  input: UseDevConsoleTargetRuntimeActionsInput,
): UseDevConsoleTargetRuntimeActionsResult {
  const {
    targetIsLive,
    mergeDevConsole,
    selfTarget,
    selfIteration,
    messageLatest,
    tLatest,
  } = input

  const stopTargetAfterInterruption = useMemoizedFn(async function stopTargetAfterInterruption(
    reason: string,
  ): Promise<{ ok: boolean; skipped: boolean; message?: string }> {
    if (!targetIsLive) {
      return { ok: true, skipped: true }
    }

    try {
      const target = await selfTarget.stop(true)
      await selfIteration
        .appendEvent({
          kind: 'abort',
          title: '中断后已停止分身',
          summary: reason,
          payload: {
            reason,
            pid: (isPresent(target?.pid) ? target?.pid : null),
            status: (isPresent(target?.status) ? target?.status : null),
          },
        })
        .catch(() => null)
      return { ok: true, skipped: false }
    } catch (error) {
      const summary = AppError.from(error).message
      await selfIteration
        .appendEvent({
          kind: 'error',
          title: '分身中断清理失败',
          summary,
          payload: {
            reason,
          },
        })
        .catch(() => null)
      return { ok: false, skipped: false, message: summary }
    }
  })

  const handleStopTargetFromOverlay = useMemoizedFn(async (): Promise<void> => {
    mergeDevConsole({ targetOverlayStopPending: true })
    try {
      const result = await stopTargetAfterInterruption('runtime-target-overlay-stop')
      if (result.skipped) {
        return
      }
      if (result.ok) {
        messageLatest.current.open({
          title: tLatest.current('devConsole.targetStopSuccessTitle'),
          description: tLatest.current('devConsole.targetStopSuccessDescription'),
          tone: 'success',
          showClose: true,
        })
      } else if (result.message) {
        messageLatest.current.open({
          title: tLatest.current('devConsole.targetStopFailedTitle'),
          description: result.message,
          tone: 'error',
          showClose: true,
        })
      }
    } finally {
      mergeDevConsole({ targetOverlayStopPending: false })
    }
  })

  return {
    stopTargetAfterInterruption,
    handleStopTargetFromOverlay,
  }
}
