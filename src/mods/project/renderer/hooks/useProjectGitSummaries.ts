import { useCallback, useEffect, useMemo, useState } from 'react'
import { Log, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'

import type { DesktopProjectGitSummariesResult } from '@velaros/ipc'
import { type DesktopProjectGitSummary } from '@velaros/ipc'

import { useMonotonicAsyncRequest, useTimerScope } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import { ensureSessionWorkspaceHydratedWithIpc } from '../../../../renderer/src/hooks/workspace/sessionWorkspace/hydrationIpc'
import { useSessionWorkspaceChangedRefresh } from '../../../../renderer/src/hooks/workspace/useSessionWorkspaceChangedRefresh'
import { useWorkspaceFilesChangedRefresh } from '../../../../renderer/src/hooks/workspace/useWorkspaceFilesChangedRefresh'

import { getActiveProjectWorkspaceRootPath } from './workspaceGitActiveRoot'
import {
  normalizeGitSummariesRootPath,
  type ProjectGitSummariesRefreshCompletion,
  type ProjectGitSummariesRefreshReason,
  type ProjectGitSummariesRefreshRequest,
  shouldSkipGitSummariesRefresh,
  WORKSPACE_GIT_FILES_CHANGED_DEBOUNCE_MS,
} from './workspaceGitSummariesRefreshPolicy'

const log = Log.tag('workspace-git-summaries')

const gitSummariesRefreshBySession = new Map<string, Promise<void>>()
const gitSummariesLastCompletedBySession = new Map<string, ProjectGitSummariesRefreshCompletion>()

interface UseProjectGitSummariesOptions {
  enabled?: boolean
  refreshKey?: number | string
  /** 挂载时拉取一次；默认 false，由调用方按需触发。 */
  refreshOnMount?: boolean
  /** 文件系统变更时防抖刷新；默认 false。仅 Chat 顶栏等需要实时 Git 的场景开启。 */
  watchFileChanges?: boolean
  /** 工作区 overview 持久化变更时刷新；默认 false。 */
  watchSessionWorkspace?: boolean
}

interface UseProjectGitSummariesResult {
  /** 所有已注册 user root 的 Git 摘要列表。 */
  summaries: DesktopProjectGitSummary[]
  /** 当前活跃 user root 的摘要，从后端批量结果中直接派生，不额外发起 IPC。 */
  activeSummary: Nullable<DesktopProjectGitSummary>
  isLoading: boolean
  error: Nullable<string>
  refresh: (options?: ProjectGitSummariesRefreshRequest) => Promise<void>
}

function isForcedGitSummariesRefresh(reason: ProjectGitSummariesRefreshReason): boolean {
  return (
    reason === 'manual' ||
    reason === 'mount' ||
    reason === 'session-workspace-changed' ||
    reason === 'workspace-bound' ||
    reason === 'refresh-key' ||
    reason === 'git-action'
  )
}

/**
 * 并行获取当前会话所有已注册 user root 的 Git 摘要列表，并派生 activeSummary。
 * 默认不订阅文件监听；Git 快照由显式 `refresh()` 或 opt-in 订阅触发。
 */
export function useProjectGitSummaries(
  sessionId: string,
  options: UseProjectGitSummariesOptions = {}
): UseProjectGitSummariesResult {
  const enabled = options.enabled ?? true
  const refreshKey = options.refreshKey
  const refreshOnMount = !!options.refreshOnMount
  const watchFileChanges = !!options.watchFileChanges
  const watchSessionWorkspace = !!options.watchSessionWorkspace
  const { abandonInFlightRequests, completeIfActive, inFlightRef, isActive, start } =
    useMonotonicAsyncRequest()
  const timers = useTimerScope('useProjectGitSummaries')
  const [summaries, setSummaries] = useState<DesktopProjectGitSummary[]>([])
  const [activeSummary, setActiveSummary] = useState<Nullable<DesktopProjectGitSummary>>(null)
  const [activeRootPath, setActiveRootPath] = useState<Nullable<string>>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)

  const refresh = useCallback(
    async (request: ProjectGitSummariesRefreshRequest = {}): Promise<void> => {
      const reason: ProjectGitSummariesRefreshReason = request.reason ?? 'manual'
      const force = request.force ?? isForcedGitSummariesRefresh(reason)

      if (!enabled) {
        abandonInFlightRequests()
        gitSummariesRefreshBySession.delete(sessionId)
        gitSummariesLastCompletedBySession.delete(sessionId)
        setSummaries([])
        setActiveSummary(null)
        setActiveRootPath(null)
        setError(null)
        setIsLoading(false)
        return
      }

      const inFlight = gitSummariesRefreshBySession.get(sessionId)
      if (inFlight) {
        log.debug('git summaries refresh coalesced with in-flight request', {
          sessionId,
          reason,
          force,
        })
        return inFlight
      }

      const refreshPromise = (async (): Promise<void> => {
        const generation = start()
        setIsLoading(true)

        try {
          const overview = await ensureSessionWorkspaceHydratedWithIpc(sessionId)
          const activeProjectRootPath = getActiveProjectWorkspaceRootPath(overview)
          if (!isActive(generation)) return

          const normalizedRootPath = normalizeGitSummariesRootPath(activeProjectRootPath)
          const lastCompleted = gitSummariesLastCompletedBySession.get(sessionId)
          if (shouldSkipGitSummariesRefresh(lastCompleted, normalizedRootPath, force)) {
            log.debug('git summaries refresh skipped (recent completion)', {
              sessionId,
              reason,
              rootPath: normalizedRootPath,
            })
            return
          }

          setActiveRootPath(activeProjectRootPath)
          if (!activeProjectRootPath) {
            setSummaries([])
            setActiveSummary(null)
            setError(null)
            gitSummariesLastCompletedBySession.set(sessionId, {
              rootPath: null,
              completedAt: Date.now(),
            })
            return
          }

          log.debug('git summaries refresh started', {
            sessionId,
            reason,
            force,
            rootPath: normalizedRootPath,
          })

          const result = Result.unwrap<DesktopProjectGitSummariesResult>(
            await rendererIpc.project.getProjectGitSummaries(sessionId)
          )
          if (!isActive(generation)) return

          const nextActiveSummary = toNullable(
            result.summaries.find((summary) => summary.rootPath === activeProjectRootPath)
          )
          setSummaries(result.summaries)
          setActiveSummary(nextActiveSummary)
          setError(null)
          gitSummariesLastCompletedBySession.set(sessionId, {
            rootPath: normalizedRootPath,
            completedAt: Date.now(),
          })
        } catch (err) {
          if (!isActive(generation)) return

          setSummaries([])
          setActiveSummary(null)
          setActiveRootPath(null)
          setError(AppError.getMessage(err))
        } finally {
          completeIfActive(generation, () => setIsLoading(false))
        }
      })()

      gitSummariesRefreshBySession.set(sessionId, refreshPromise)
      try {
        await refreshPromise
      } finally {
        if (gitSummariesRefreshBySession.get(sessionId) === refreshPromise) {
          gitSummariesRefreshBySession.delete(sessionId)
        }
      }
    },
    [abandonInFlightRequests, completeIfActive, enabled, isActive, sessionId, start]
  )

  useEffect(() => {
    if (!refreshOnMount) return

    void refresh({ reason: 'mount', force: true })
  }, [refresh, refreshKey, refreshOnMount])

  const refreshFromFilesChanged = useMemo(
    () =>
      timers.debounce(WORKSPACE_GIT_FILES_CHANGED_DEBOUNCE_MS, () => {
        void refresh({ reason: 'files-changed' })
      }),
    [refresh, timers]
  )

  useEffect(() => () => refreshFromFilesChanged.dispose(), [refreshFromFilesChanged])

  const refreshFromSessionWorkspaceChanged = useCallback((): void => {
    void refresh({ reason: 'session-workspace-changed', force: true })
  }, [refresh])

  useSessionWorkspaceChangedRefresh({
    sessionId,
    enabled: enabled && watchSessionWorkspace,
    refreshInFlightRef: inFlightRef,
    refresh: refreshFromSessionWorkspaceChanged,
  })
  useWorkspaceFilesChangedRefresh({
    sessionId,
    rootPath: activeRootPath,
    enabled: enabled && watchFileChanges,
    refreshInFlightRef: inFlightRef,
    onChanged: refreshFromFilesChanged,
  })

  return {
    summaries,
    activeSummary,
    isLoading,
    error,
    refresh,
  }
}
