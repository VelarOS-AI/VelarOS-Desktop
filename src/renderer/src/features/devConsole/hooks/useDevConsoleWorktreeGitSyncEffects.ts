import { useEffect } from 'react'

import { Result } from '@shared/result'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import type { useDevConsoleLocalState } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import { rendererIpc } from '@/ipc'

type MergeDevConsole = ReturnType<typeof useDevConsoleLocalState>[1]
const log = Log.tag('dev-console-worktree-git-sync')

export interface UseDevConsoleWorktreeGitSyncEffectsInput {
  mergeDevConsole: MergeDevConsole
  sessionId: string
  targetWorkspaceRoot: Nullable<string>
  targetWorkspaceMode?: string
  worktreeGitRefreshKey: string
}

/** Keeps Dev Console worktree pending-change flag and git summary rows aligned with IPC + ledger signals. */
export function useDevConsoleWorktreeGitSyncEffects(
  input: UseDevConsoleWorktreeGitSyncEffectsInput,
): void {
  const {
    mergeDevConsole,
    sessionId,
    targetWorkspaceRoot,
    targetWorkspaceMode,
    worktreeGitRefreshKey,
  } = input

  const {
    abandonInFlightRequests: abandonWorktreeGitSummaryQuery,
    completeIfActive: completeWorktreeGitSummaryQueryIfActive,
    isActive: isWorktreeGitSummaryQueryActive,
    start: startWorktreeGitSummaryQuery,
  } = useMonotonicAsyncRequest()

  useEffect(() => {
    if (!targetWorkspaceRoot || targetWorkspaceMode !== 'worktree') {
      abandonWorktreeGitSummaryQuery()
      mergeDevConsole({ worktreeGitSummary: null })
      return
    }

    const generation = startWorktreeGitSummaryQuery()

    void (async () => {
      try {
        const summary = Result.unwrap(
          await rendererIpc.workspace.getWorkspaceGitSummaryAtPath(sessionId, targetWorkspaceRoot),
        )

        if (!isWorktreeGitSummaryQueryActive(generation)) {
          return
        }

        mergeDevConsole({ worktreeGitSummary: summary })
      } catch (error) {
        log.debug('读取工作树 Git 摘要失败', {
          sessionId,
          targetWorkspaceRoot,
          error,
        })
        if (!isWorktreeGitSummaryQueryActive(generation)) {
          return
        }

        mergeDevConsole({ worktreeGitSummary: null })
      } finally {
        completeWorktreeGitSummaryQueryIfActive(generation)
      }
    })()

    return () => {
      abandonWorktreeGitSummaryQuery()
    }
  }, [
    abandonWorktreeGitSummaryQuery,
    completeWorktreeGitSummaryQueryIfActive,
    isWorktreeGitSummaryQueryActive,
    mergeDevConsole,
    sessionId,
    startWorktreeGitSummaryQuery,
    targetWorkspaceMode,
    targetWorkspaceRoot,
    worktreeGitRefreshKey,
  ])
}
