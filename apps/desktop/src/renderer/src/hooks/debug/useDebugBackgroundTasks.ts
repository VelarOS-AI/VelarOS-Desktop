import { useEffect, useState } from 'react'
import type { SystemBackgroundTaskRecord } from '@velaros-ai/system-tools/contracts'

import { rendererIpc } from '@/ipc'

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
    const unsubscribe = rendererIpc.chat.onBackgroundTasksChanged((event) => {
      if (event.sessionId !== sessionId) return
      refreshBackgroundTasks()
    })

    return () => {
      active = false
      unsubscribe()
    }
  }, [enabled, sessionId])

  return backgroundTasks
}
