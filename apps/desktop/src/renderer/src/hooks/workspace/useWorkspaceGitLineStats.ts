import { useCallback, useEffect, useMemo, useState } from 'react'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type { SystemWorkspaceGitLineStatsSnapshot } from '@velaros-ai/core/types'

import { useMonotonicAsyncRequest, useTimerScope } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import { ensureSessionWorkspaceHydratedWithIpc } from './sessionWorkspace/hydrationIpc'
import { useWorkspaceFilesChangedRefresh } from './useWorkspaceFilesChangedRefresh'
import { getActiveProjectWorkspaceRootPath } from './workspaceGitActiveRoot'
import {
  normalizeGitLineStatsRootPath,
  shouldSkipGitLineStatsRefresh,
  WORKSPACE_GIT_LINE_STATS_FILES_CHANGED_DEBOUNCE_MS,
  type WorkspaceGitLineStatsRefreshCompletion,
  type WorkspaceGitLineStatsRefreshReason,
  type WorkspaceGitLineStatsRefreshRequest,
} from './workspaceGitLineStatsRefreshPolicy'

const log = Log.tag('workspace-git-line-stats')

const lineStatsRefreshBySession = new Map<string, Promise<void>>()
const lineStatsLastCompletedBySession = new Map<string, WorkspaceGitLineStatsRefreshCompletion>()

export interface UseWorkspaceGitLineStatsOptions {
  enabled?: boolean
  /** 项目挂载时拉取一次，用于顶栏识别仓库与初始 +/-。 */
  refreshOnMount?: boolean
  /** 文件变更时防抖刷新 lineStats；Workbench 顶栏专用。 */
  watchFileChanges?: boolean
}

interface UseWorkspaceGitLineStatsResult {
  snapshot: Nullable<SystemWorkspaceGitLineStatsSnapshot>
  isLoading: boolean
  error: Nullable<string>
  refresh: (options?: WorkspaceGitLineStatsRefreshRequest) => Promise<void>
}

function isForcedLineStatsRefresh(reason: WorkspaceGitLineStatsRefreshReason): boolean {
  return (
    reason === 'manual' ||
    reason === 'mount' ||
    reason === 'workspace-bound' ||
    reason === 'git-action'
  )
}

/**
 * 轻量 Git 行数统计：只 IPC `getWorkspaceGitLineStats`，不拉 status/branches 全量快照。
 */
export function useWorkspaceGitLineStats(
  sessionId: string,
  options: UseWorkspaceGitLineStatsOptions = {},
): UseWorkspaceGitLineStatsResult {
  const enabled = options.enabled ?? true
  const refreshOnMount = !!options.refreshOnMount
  const watchFileChanges = !!options.watchFileChanges
  const { abandonInFlightRequests, completeIfActive, inFlightRef, isActive, start } =
    useMonotonicAsyncRequest()
  const timers = useTimerScope('useWorkspaceGitLineStats')
  const [snapshot, setSnapshot] = useState<Nullable<SystemWorkspaceGitLineStatsSnapshot>>(null)
  const [activeRootPath, setActiveRootPath] = useState<Nullable<string>>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)

  const refresh = useCallback(async (request: WorkspaceGitLineStatsRefreshRequest = {}): Promise<void> => {
    const reason: WorkspaceGitLineStatsRefreshReason = request.reason ?? 'manual'
    const force = request.force ?? isForcedLineStatsRefresh(reason)

    if (!enabled) {
      abandonInFlightRequests()
      lineStatsRefreshBySession.delete(sessionId)
      lineStatsLastCompletedBySession.delete(sessionId)
      setSnapshot(null)
      setActiveRootPath(null)
      setError(null)
      setIsLoading(false)
      return
    }

    const inFlight = lineStatsRefreshBySession.get(sessionId)
    if (inFlight) {
      log.debug('git line stats refresh coalesced with in-flight request', { sessionId, reason, force })
      return inFlight
    }

    const refreshPromise = (async (): Promise<void> => {
      const generation = start()
      setIsLoading(true)

      try {
        const overview = await ensureSessionWorkspaceHydratedWithIpc(sessionId)
        const activeProjectRootPath = getActiveProjectWorkspaceRootPath(overview)
        if (!isActive(generation)) return

        const normalizedRootPath = normalizeGitLineStatsRootPath(activeProjectRootPath)
        const lastCompleted = lineStatsLastCompletedBySession.get(sessionId)
        if (shouldSkipGitLineStatsRefresh(lastCompleted, normalizedRootPath, force)) {
          log.debug('git line stats refresh skipped (recent completion)', {
            sessionId,
            reason,
            rootPath: normalizedRootPath,
          })
          return
        }

        setActiveRootPath(activeProjectRootPath)
        if (!activeProjectRootPath) {
          setSnapshot(null)
          setError(null)
          lineStatsLastCompletedBySession.set(sessionId, {
            rootPath: null,
            completedAt: Date.now(),
          })
          return
        }

        log.debug('git line stats refresh started', {
          sessionId,
          reason,
          force,
          rootPath: normalizedRootPath,
        })

        const nextSnapshot = Result.unwrap<SystemWorkspaceGitLineStatsSnapshot>(
          await rendererIpc.workspace.getWorkspaceGitLineStats(sessionId),
        )
        if (!isActive(generation)) return

        setSnapshot(nextSnapshot)
        setError(null)
        lineStatsLastCompletedBySession.set(sessionId, {
          rootPath: normalizedRootPath,
          completedAt: Date.now(),
        })
      } catch (err) {
        if (!isActive(generation)) return

        setSnapshot(null)
        setActiveRootPath(null)
        setError(AppError.getMessage(err))
      } finally {
        completeIfActive(generation, () => setIsLoading(false))
      }
    })()

    lineStatsRefreshBySession.set(sessionId, refreshPromise)
    try {
      await refreshPromise
    } finally {
      if (lineStatsRefreshBySession.get(sessionId) === refreshPromise) {
        lineStatsRefreshBySession.delete(sessionId)
      }
    }
  }, [abandonInFlightRequests, completeIfActive, enabled, isActive, sessionId, start])

  useEffect(() => {
    if (!refreshOnMount) return

    void refresh({ reason: 'mount', force: true })
  }, [refresh, refreshOnMount])

  const refreshFromFilesChanged = useMemo(
    () =>
      timers.debounce(WORKSPACE_GIT_LINE_STATS_FILES_CHANGED_DEBOUNCE_MS, () => {
        void refresh({ reason: 'files-changed' })
      }),
    [refresh, timers],
  )

  useEffect(() => () => refreshFromFilesChanged.dispose(), [refreshFromFilesChanged])

  useWorkspaceFilesChangedRefresh({
    sessionId,
    rootPath: activeRootPath,
    enabled: enabled && watchFileChanges,
    refreshInFlightRef: inFlightRef,
    onChanged: refreshFromFilesChanged,
  })

  return {
    snapshot,
    isLoading,
    error,
    refresh,
  }
}
