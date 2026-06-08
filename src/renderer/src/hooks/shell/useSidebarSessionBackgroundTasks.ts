import { useCallback, useEffect, useMemo, useState } from 'react'

import { Result } from '@velaros/core/result'
import { useInterval, useMonotonicAsyncRequest } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

const SidebarBackgroundTasksPollIntervalMs = 2000

interface UseSidebarSessionBackgroundTasksOptions {
  enabled?: boolean
  refreshKey?: number | string
}

interface UseSidebarSessionBackgroundTasksResult {
  runningSessionIds: ReadonlySet<string>
  refresh: () => Promise<void>
}

export function useSidebarSessionBackgroundTasks(
  sessionIds: readonly string[],
  options?: UseSidebarSessionBackgroundTasksOptions
): UseSidebarSessionBackgroundTasksResult {
  const enabled = options?.enabled ?? true
  const refreshKey = options?.refreshKey
  const { abandonInFlightRequests, completeIfActive, isActive, start } = useMonotonicAsyncRequest()
  const [runningSessionIds, setRunningSessionIds] = useState<ReadonlySet<string>>(() => new Set())

  const normalizedSessionIds = useMemo(
    () => [...new Set(sessionIds.map((sessionId) => sessionId.trim()).filter(Boolean))],
    [sessionIds]
  )

  const refresh = useCallback(async (): Promise<void> => {
    if (!enabled || normalizedSessionIds.isEmpty) {
      abandonInFlightRequests()
      setRunningSessionIds(new Set())
      return
    }

    const generation = start()

    try {
      const results = await Promise.all(
        normalizedSessionIds.map(async (sessionId) => {
          try {
            const tasks = Result.unwrap(
              await rendererIpc.chat.listBackgroundTasks(sessionId, {
                onlyRunning: true,
                limit: 1,
              })
            )
            return { sessionId, hasRunning: tasks.length > 0 }
          } catch {
            return { sessionId, hasRunning: false }
          }
        })
      )

      if (!isActive(generation)) return

      setRunningSessionIds(
        new Set(results.filter((result) => result.hasRunning).map((result) => result.sessionId))
      )
    } finally {
      completeIfActive(generation, () => {})
    }
  }, [
    abandonInFlightRequests,
    completeIfActive,
    enabled,
    isActive,
    normalizedSessionIds,
    start,
  ])

  useInterval(
    () => {
      void refresh()
    },
    enabled && !normalizedSessionIds.isEmpty ? SidebarBackgroundTasksPollIntervalMs : undefined,
    { immediate: true }
  )

  useEffect(() => {
    void refresh()
  }, [refresh, refreshKey])

  return { runningSessionIds, refresh }
}
