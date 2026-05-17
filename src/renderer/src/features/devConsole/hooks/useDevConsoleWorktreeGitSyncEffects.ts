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
  lockedWorkspaceRoot: string | null
  promotionIntentMergeBaseEligible: boolean
  latestPromotionIntentMessageId: string | undefined
  targetBranchName: LooseOptional<string>
  targetRoot: LooseOptional<string>
  targetWorkspaceRoot: string | null
  targetWorkspaceMode: string | undefined
  worktreeGitRefreshKey: string
}

/** Keeps Dev Console worktree pending-change flag and git summary rows aligned with IPC + ledger signals. */
export function useDevConsoleWorktreeGitSyncEffects(
  input: UseDevConsoleWorktreeGitSyncEffectsInput,
): void {
  const {
    mergeDevConsole,
    sessionId,
    lockedWorkspaceRoot,
    promotionIntentMergeBaseEligible,
    latestPromotionIntentMessageId,
    targetBranchName,
    targetRoot,
    targetWorkspaceRoot,
    targetWorkspaceMode,
    worktreeGitRefreshKey,
  } = input

  const {
    abandonInFlightRequests: abandonWorktreeGitPendingQuery,
    completeIfActive: completeWorktreeGitPendingQueryIfActive,
    isActive: isWorktreeGitPendingQueryActive,
    start: startWorktreeGitPendingQuery,
  } = useMonotonicAsyncRequest()

  const {
    abandonInFlightRequests: abandonWorktreeGitSummaryQuery,
    completeIfActive: completeWorktreeGitSummaryQueryIfActive,
    isActive: isWorktreeGitSummaryQueryActive,
    start: startWorktreeGitSummaryQuery,
  } = useMonotonicAsyncRequest()

  useEffect(() => {
    if (!promotionIntentMergeBaseEligible || !lockedWorkspaceRoot) {
      abandonWorktreeGitPendingQuery()
      mergeDevConsole({ worktreeGitHasPendingChanges: null })
      return
    }

    const generation = startWorktreeGitPendingQuery()

    void (async () => {
      try {
        const pending = Result.unwrap(
          await rendererIpc.selfIteration.getSelfIterationTargetWorktreeHasPendingChanges({
            workspaceRoot: lockedWorkspaceRoot,
            chatSessionId: sessionId,
          }),
        )

        if (!isWorktreeGitPendingQueryActive(generation)) {
          return
        }

        mergeDevConsole({ worktreeGitHasPendingChanges: pending })
      } catch (error) {
        log.debug('读取自迭代工作树待处理变更标记失败', {
          sessionId,
          workspaceRoot: lockedWorkspaceRoot,
          error,
        })
        if (!isWorktreeGitPendingQueryActive(generation)) {
          return
        }

        mergeDevConsole({ worktreeGitHasPendingChanges: false })
      } finally {
        completeWorktreeGitPendingQueryIfActive(generation)
      }
    })()

    return () => {
      abandonWorktreeGitPendingQuery()
    }
  }, [
    abandonWorktreeGitPendingQuery,
    completeWorktreeGitPendingQueryIfActive,
    isWorktreeGitPendingQueryActive,
    latestPromotionIntentMessageId,
    lockedWorkspaceRoot,
    mergeDevConsole,
    promotionIntentMergeBaseEligible,
    sessionId,
    startWorktreeGitPendingQuery,
    targetBranchName,
    targetRoot,
  ])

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
