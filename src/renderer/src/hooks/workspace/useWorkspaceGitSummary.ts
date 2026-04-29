import { useCallback, useEffect, useRef, useState } from 'react'
import { Result } from '@shared/result'
import type { SystemWorkspaceGitSummary } from '@shared/types'
import { subscribeSessionWorkspaceChanged } from './sessionWorkspacePersistence'

const GIT_SUMMARY_REFRESH_MS = 5000

interface UseWorkspaceGitSummaryResult {
  summary: SystemWorkspaceGitSummary | null
  isLoading: boolean
  error: string | null
  refresh: () => Promise<void>
}

export function useWorkspaceGitSummary(
  sessionId: string,
  options?: {
    enabled?: boolean
    refreshKey?: number | string
  }
): UseWorkspaceGitSummaryResult {
  const enabled = options?.enabled ?? true
  const refreshKey = options?.refreshKey
  const requestIdRef = useRef(0)
  const [summary, setSummary] = useState<SystemWorkspaceGitSummary | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    if (!enabled) {
      setSummary(null)
      setError(null)
      return
    }

    const requestId = requestIdRef.current + 1
    requestIdRef.current = requestId
    setIsLoading(true)

    try {
      const nextSummary = Result.unwrap(await window.api.getWorkspaceGitSummary(sessionId))
      if (requestIdRef.current !== requestId) {
        return
      }

      setSummary(nextSummary)
      setError(null)
    } catch (err) {
      if (requestIdRef.current !== requestId) {
        return
      }

      setSummary(null)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (requestIdRef.current === requestId) {
        setIsLoading(false)
      }
    }
  }, [enabled, sessionId])

  useEffect(() => {
    void refresh()
  }, [refresh, refreshKey])

  useEffect(() => {
    if (!enabled) {
      return
    }

    const interval = window.setInterval(() => {
      void refresh()
    }, GIT_SUMMARY_REFRESH_MS)

    return () => window.clearInterval(interval)
  }, [enabled, refresh])

  useEffect(() => {
    return subscribeSessionWorkspaceChanged((event) => {
      if (event.sessionId !== sessionId) {
        return
      }

      void refresh()
    })
  }, [refresh, sessionId])

  return {
    summary,
    isLoading,
    error,
    refresh,
  }
}
