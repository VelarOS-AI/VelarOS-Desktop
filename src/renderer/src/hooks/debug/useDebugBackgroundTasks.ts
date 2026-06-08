import { useEffect, useState } from 'react'

import type { SystemBackgroundTaskRecord } from '@velaros/core/types'
import { rendererIpc } from '@/ipc'

const BACKGROUND_TASK_POLL_MS = 4_000

export function useDebugBackgroundTasks(
  enabled: boolean,
  sessionId: string
): SystemBackgroundTaskRecord[] {
  const [backgroundTasks, setBackgroundTasks] = useState<SystemBackgroundTaskRecord[]>([])

  useEffect(() => {
    if (!enabled) {
      setBackgroundTasks([])
      return undefined
    }

    let active = true

    const refreshBackgroundTasks = (): void => {
      void rendererIpc.chat.listBackgroundTasks(sessionId, { limit: 40 }).then((result) => {
        if (!active) return
        setBackgroundTasks(result.ok ? result.data : [])
      })
    }

    refreshBackgroundTasks()
    const timer = window.setInterval(refreshBackgroundTasks, BACKGROUND_TASK_POLL_MS)

    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [enabled, sessionId])

  return backgroundTasks
}
