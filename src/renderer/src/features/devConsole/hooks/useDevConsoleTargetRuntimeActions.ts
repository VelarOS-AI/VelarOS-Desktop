import { AppError } from '@shared/error'
import { useMemoizedFn } from '@hooks/generic'
import type { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { sleepMs } from '@utils/async/sleepMs'
import type { useDevConsoleLocalState } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import type { useDevelopmentWorkspaceLock } from '@/features/devConsole/hooks/useDevelopmentWorkspaceLock'
import type { useSelfIterationLedger } from '@/features/devConsole/hooks/useSelfIterationLedger'
import type { useSelfIterationTarget } from '@/features/devConsole/hooks/useSelfIterationTarget'

type MergeDevConsole = ReturnType<typeof useDevConsoleLocalState>[1]

type MessagingRefs = Pick<ReturnType<typeof useStableGlobalMessageTranslate>, 'messageLatest' | 'tLatest'>

export interface UseDevConsoleTargetRuntimeActionsInput extends MessagingRefs {
  targetIsLive: boolean
  targetCommand: string
  draftObjective: string
  activeSelfRun: ReturnType<typeof useSelfIterationLedger>['activeRun']
  mergeDevConsole: MergeDevConsole
  selfTarget: Pick<ReturnType<typeof useSelfIterationTarget>, 'start' | 'stop'>
  selfIteration: Pick<
    ReturnType<typeof useSelfIterationLedger>,
    'ensureRun' | 'appendEvent'
  >
  workspaceLock: Pick<ReturnType<typeof useDevelopmentWorkspaceLock>, 'ensureActiveRoot'>
  closedLoopDefaultObjective: string
}

export interface UseDevConsoleTargetRuntimeActionsResult {
  stopTargetAfterInterruption: (
    reason: string,
  ) => Promise<{ ok: boolean; skipped: boolean; message?: string }>
  handleStopTargetFromOverlay: () => Promise<void>
  handleStartTarget: () => Promise<void>
  handleRestartTarget: () => Promise<void>
}

export function useDevConsoleTargetRuntimeActions(
  input: UseDevConsoleTargetRuntimeActionsInput,
): UseDevConsoleTargetRuntimeActionsResult {
  const {
    targetIsLive,
    targetCommand,
    draftObjective,
    activeSelfRun,
    mergeDevConsole,
    selfTarget,
    selfIteration,
    workspaceLock,
    messageLatest,
    tLatest,
    closedLoopDefaultObjective,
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

  const handleStartTarget = useMemoizedFn(async (): Promise<void> => {
    try {
      const objective =
        draftObjective.trim() || activeSelfRun?.objective || closedLoopDefaultObjective
      const run = activeSelfRun ?? (await selfIteration.ensureRun(objective))
      const target = await selfTarget.start(targetCommand.trim() || undefined, {
        runId: run.id,
        objective,
        useWorktree: true,
      })
      if (target) {
        if (target.workspace?.targetRoot) {
          mergeDevConsole({ iterationWorkspaceRoot: target.workspace.targetRoot })
          await workspaceLock.ensureActiveRoot(target.workspace.targetRoot)
        }
        await selfIteration
          .appendEvent({
            kind: 'note',
            title: '分身已启动',
            summary: target.command,
            payload: {
              pid: target.pid,
              logPath: target.logPath,
              remoteDebuggingPort: target.remoteDebuggingPort,
              targetWorkspace: target.workspace,
            },
          })
          .catch(() => null)
      }
    } catch (error) {
      messageLatest.current.open({
        title: tLatest.current('devConsole.targetStartFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
    }
  })

  const handleRestartTarget = useMemoizedFn(async (): Promise<void> => {
    try {
      const objective =
        draftObjective.trim() || activeSelfRun?.objective || closedLoopDefaultObjective
      const run = activeSelfRun ?? (await selfIteration.ensureRun(objective))
      await selfTarget.stop(true)
      await sleepMs(800)
      const target = await selfTarget.start(targetCommand.trim() || undefined, {
        runId: run.id,
        objective,
        useWorktree: true,
      })
      if (target) {
        if (target.workspace?.targetRoot) {
          mergeDevConsole({ iterationWorkspaceRoot: target.workspace.targetRoot })
          await workspaceLock.ensureActiveRoot(target.workspace.targetRoot)
        }
        await selfIteration
          .appendEvent({
            kind: 'note',
            title: '分身已重启',
            summary: target.command,
            payload: {
              pid: target.pid,
              logPath: target.logPath,
              remoteDebuggingPort: target.remoteDebuggingPort,
              targetWorkspace: target.workspace,
            },
          })
          .catch(() => null)
      }
    } catch (error) {
      messageLatest.current.open({
        title: tLatest.current('devConsole.targetRestartFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
    }
  })

  return {
    stopTargetAfterInterruption,
    handleStopTargetFromOverlay,
    handleStartTarget,
    handleRestartTarget,
  }
}
