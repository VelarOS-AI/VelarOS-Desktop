import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import { useMemoizedFn } from '@hooks/generic'
import type { useDevConsoleLocalState } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import type { useSelfIterationLedger } from '@/features/devConsole/hooks/useSelfIterationLedger'
import type { useSelfIterationTargetInspection } from '@/features/devConsole/hooks/useSelfIterationTargetInspection'
import { collectDomOutline, formatDomOutline } from '@/features/devConsole/models/devConsoleInspection'
import { rendererIpc } from '@/ipc'

type MergeDevConsole = ReturnType<typeof useDevConsoleLocalState>[1]

export interface UseDevConsolePageTargetInspectionActionsInput {
  mergeDevConsole: MergeDevConsole
  targetInspection: Pick<ReturnType<typeof useSelfIterationTargetInspection>, 'waitForReady'>
  selfIteration: Pick<ReturnType<typeof useSelfIterationLedger>, 'appendEvent'>
}

export function useDevConsolePageTargetInspectionActions(
  input: UseDevConsolePageTargetInspectionActionsInput,
): {
  handleInspectTargetRuntime: () => Promise<void>
  handleCaptureWindow: () => Promise<void>
  handleCaptureDomOutline: () => void
} {
  const { mergeDevConsole, targetInspection, selfIteration } = input

  const handleInspectTargetRuntime = useMemoizedFn(async (): Promise<void> => {
    try {
      mergeDevConsole({ inspectorError: null })
      const snapshot = await targetInspection.waitForReady({
        includeConsole: true,
        includeDom: true,
        includeScreenshot: true,
        timeoutMs: 8_000,
      })
      if (snapshot) {
        await selfIteration
          .appendEvent({
            kind: snapshot.error ? 'error' : 'note',
            title: snapshot.error ? '分身运行检查失败' : '分身运行已检查',
            summary: snapshot.error ?? snapshot.url ?? snapshot.title,
            payload: {
              selectedPageId: snapshot.selectedPageId,
              pageCount: snapshot.pages.length,
              consoleCount: snapshot.consoleEntries.length,
              domCount: snapshot.domOutline.length,
            },
          })
          .catch(() => null)
      }
    } catch (error) {
      mergeDevConsole({ inspectorError: AppError.from(error).message })
    }
  })

  const handleCaptureWindow = useMemoizedFn(async (): Promise<void> => {
    try {
      mergeDevConsole({
        screenshot: Result.unwrap(await rendererIpc.selfIteration.captureWindow()),
        inspectorError: null,
      })
    } catch (error) {
      mergeDevConsole({ inspectorError: AppError.from(error).message })
    }
  })

  const handleCaptureDomOutline = useMemoizedFn((): void => {
    mergeDevConsole({
      inspectorError: null,
      domOutline: formatDomOutline(collectDomOutline()),
    })
  })

  return {
    handleInspectTargetRuntime,
    handleCaptureWindow,
    handleCaptureDomOutline,
  }
}
