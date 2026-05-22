import { useCallback, useEffect, useState } from 'react'

import { Result } from '@shared/result'
import type { SystemWorkspaceGitSummariesResult, SystemWorkspaceGitSummary } from '@shared/types'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import { ensureSessionWorkspaceHydratedWithIpc } from './sessionWorkspace/hydrationIpc'
import { useSessionWorkspaceChangedRefresh } from './useSessionWorkspaceChangedRefresh'
import { useWorkspaceFilesChangedRefresh } from './useWorkspaceFilesChangedRefresh'
import { getActiveProjectWorkspaceRootPath } from './workspaceGitActiveRoot'

interface UseWorkspaceGitSummariesResult {
  /** 所有已注册 user root 的 Git 摘要列表。 */
  summaries: SystemWorkspaceGitSummary[]
  /** 当前活跃 user root 的摘要，从后端批量结果中直接派生，不额外发起 IPC。 */
  activeSummary: Nullable<SystemWorkspaceGitSummary>
  isLoading: boolean
  error: Nullable<string>
  refresh: () => Promise<void>
}

/**
 * 并行获取当前会话所有已注册 user root 的 Git 摘要列表，并派生 activeSummary。
 * 一次 IPC 替代原来的 双 hook + 双 IPC 模式。
 */
export function useWorkspaceGitSummaries(
  sessionId: string,
  options?: {
    enabled?: boolean
    refreshKey?: number | string
  },
): UseWorkspaceGitSummariesResult {
  const enabled = options?.enabled ?? true
  const refreshKey = options?.refreshKey
  const { abandonInFlightRequests, completeIfActive, inFlightRef, isActive, start } =
    useMonotonicAsyncRequest()
  const [summaries, setSummaries] = useState<SystemWorkspaceGitSummary[]>([])
  const [activeSummary, setActiveSummary] = useState<Nullable<SystemWorkspaceGitSummary>>(null)
  const [activeRootPath, setActiveRootPath] = useState<Nullable<string>>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)

  const refresh = useCallback(async (): Promise<void> => {
    if (!enabled) {
      abandonInFlightRequests()
      setSummaries([])
      setActiveSummary(null)
      setActiveRootPath(null)
      setError(null)
      setIsLoading(false)
      return
    }

    const generation = start()
    setIsLoading(true)

    try {
      const overview = await ensureSessionWorkspaceHydratedWithIpc(sessionId)
      const activeProjectRootPath = getActiveProjectWorkspaceRootPath(overview)
      if (!isActive(generation)) {
        return
      }

      setActiveRootPath(activeProjectRootPath)
      if (!activeProjectRootPath) {
        setSummaries([])
        setActiveSummary(null)
        setError(null)
        return
      }

      const result = Result.unwrap<SystemWorkspaceGitSummariesResult>(
        await rendererIpc.workspace.getWorkspaceGitSummaries(sessionId),
      )
      if (!isActive(generation)) {
        return
      }

      const nextActiveSummary = toNullable(
        result.summaries.find((summary) => summary.rootPath === activeProjectRootPath),
      )
      setSummaries(result.summaries)
      setActiveSummary(nextActiveSummary)
      setError(null)
    } catch (err) {
      if (!isActive(generation)) {
        return
      }

      setSummaries([])
      setActiveSummary(null)
      setActiveRootPath(null)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      completeIfActive(generation, () => setIsLoading(false))
    }
  }, [abandonInFlightRequests, completeIfActive, enabled, isActive, sessionId, start])

  useEffect(() => {
    void refresh()
  }, [refresh, refreshKey])

  useSessionWorkspaceChangedRefresh({
    sessionId,
    enabled,
    refreshInFlightRef: inFlightRef,
    refresh,
  })
  useWorkspaceFilesChangedRefresh({
    sessionId,
    rootPath: activeRootPath,
    enabled,
    refreshInFlightRef: inFlightRef,
    onChanged: refresh,
  })

  return {
    summaries,
    activeSummary,
    isLoading,
    error,
    refresh,
  }
}
