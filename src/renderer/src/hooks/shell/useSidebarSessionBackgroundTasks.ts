import { useCallback, useEffect, useMemo, useState } from 'react'

import { isBlank, isEmpty } from '@velaros-ai/core'

import { useMonotonicAsyncRequest } from '@/hooks/generic'
import { rendererIpc } from '@/ipc'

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
    () => [
      ...new Set(
        sessionIds.map((sessionId) => sessionId.trim()).filter((sessionId) => !isBlank(sessionId))
      ),
    ],
    [sessionIds]
  )

  const refresh = useCallback(async (): Promise<void> => {
    if (!enabled || isEmpty(normalizedSessionIds)) {
      abandonInFlightRequests()
      setRunningSessionIds(new Set())
      return
    }

    const generation = start()

    try {
      const result = await rendererIpc.chat.listBackgroundTasks(normalizedSessionIds, {
        onlyRunning: true,
        limit: Math.min(100, Math.max(1, normalizedSessionIds.length * 5)),
      })

      if (!isActive(generation)) return

      setRunningSessionIds(
        new Set(
          result.ok
            ? result.data.flatMap((task) => (task.sessionId ? [task.sessionId] : []))
            : []
        )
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

  useEffect(() => {
    void refresh()
  }, [refresh, refreshKey])

  useEffect(() => {
    if (!enabled || isEmpty(normalizedSessionIds)) return undefined

    return rendererIpc.chat.onBackgroundTasksChanged((event) => {
      if (!event.sessionId || !normalizedSessionIds.includes(event.sessionId)) return
      void refresh()
    })
  }, [enabled, normalizedSessionIds, refresh])

  return { runningSessionIds, refresh }
}
