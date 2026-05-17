import { useCallback, useEffect, useState } from 'react'

import { Result } from '@shared/result'
import type { SystemWorkspaceGitSummary } from '@shared/types'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import { ensureSessionWorkspaceHydratedWithIpc } from './sessionWorkspace/hydrationIpc'
import { useSessionWorkspaceChangedRefresh } from './useSessionWorkspaceChangedRefresh'

interface UseWorkspaceGitSummaryResult {
  summary: Nullable<SystemWorkspaceGitSummary>
  isLoading: boolean
  error: Nullable<string>
  refresh: () => Promise<void>
}

export function useWorkspaceGitSummary(
  sessionId: string,
  options?: {
    enabled?: boolean
    refreshKey?: number | string
  },
): UseWorkspaceGitSummaryResult {
  const enabled = options?.enabled ?? true
  const refreshKey = options?.refreshKey
  const { abandonInFlightRequests, completeIfActive, inFlightRef, isActive, start } =
    useMonotonicAsyncRequest()
  const [summary, setSummary] = useState<Nullable<SystemWorkspaceGitSummary>>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)

  const refresh = useCallback(async (): Promise<void> => {
    if (!enabled) {
      abandonInFlightRequests()
      setSummary(null)
      setError(null)
      setIsLoading(false)
      return
    }

    const generation = start()
    setIsLoading(true)

    try {
      await ensureSessionWorkspaceHydratedWithIpc(sessionId)
      const nextSummary = Result.unwrap(await rendererIpc.workspace.getWorkspaceGitSummary(sessionId))
      if (!isActive(generation)) {
        return
      }

      setSummary(nextSummary)
      setError(null)
    } catch (err) {
      if (!isActive(generation)) {
        return
      }

      setSummary(null)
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

  return {
    summary,
    isLoading,
    error,
    refresh,
  }
}
