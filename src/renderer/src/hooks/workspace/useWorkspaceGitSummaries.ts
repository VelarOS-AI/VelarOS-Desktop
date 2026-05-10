import { useCallback, useEffect, useRef, useState } from 'react'
import { Result } from '@shared/result'
import type { SystemWorkspaceGitSummariesResult, SystemWorkspaceGitSummary } from '@shared/types'
import {
  ensureSessionWorkspaceHydrated,
  subscribeSessionWorkspaceChanged,
} from './sessionWorkspacePersistence'

interface UseWorkspaceGitSummariesResult {
  /** 所有已注册 user root 的 Git 摘要列表。 */
  summaries: SystemWorkspaceGitSummary[]
  /** 当前活跃 user root 的摘要，从后端批量结果中直接派生，不额外发起 IPC。 */
  activeSummary: SystemWorkspaceGitSummary | null
  isLoading: boolean
  error: string | null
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
  }
): UseWorkspaceGitSummariesResult {
  const enabled = options?.enabled ?? true
  const refreshKey = options?.refreshKey
  const requestIdRef = useRef(0)
  const isRefreshingRef = useRef(false)
  const [summaries, setSummaries] = useState<SystemWorkspaceGitSummary[]>([])
  const [activeSummary, setActiveSummary] = useState<SystemWorkspaceGitSummary | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    if (!enabled) {
      setSummaries([])
      setActiveSummary(null)
      setError(null)
      return
    }

    const requestId = requestIdRef.current + 1
    requestIdRef.current = requestId
    isRefreshingRef.current = true
    setIsLoading(true)

    try {
      await ensureSessionWorkspaceHydrated(sessionId)
      const result = Result.unwrap<SystemWorkspaceGitSummariesResult>(
        await window.api.getWorkspaceGitSummaries(sessionId)
      )
      if (requestIdRef.current !== requestId) {
        return
      }

      setSummaries(result.summaries)
      setActiveSummary(result.activeSummary)
      setError(null)
    } catch (err) {
      if (requestIdRef.current !== requestId) {
        return
      }

      setSummaries([])
      setActiveSummary(null)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (requestIdRef.current === requestId) {
        setIsLoading(false)
        isRefreshingRef.current = false
      }
    }
  }, [enabled, sessionId])

  useEffect(() => {
    void refresh()
  }, [refresh, refreshKey])

  useEffect(() => {
    return subscribeSessionWorkspaceChanged((event) => {
      if (event.sessionId !== sessionId) {
        return
      }

      if (isRefreshingRef.current) {
        return
      }

      void refresh()
    })
  }, [refresh, sessionId])

  return {
    summaries,
    activeSummary,
    isLoading,
    error,
    refresh,
  }
}
