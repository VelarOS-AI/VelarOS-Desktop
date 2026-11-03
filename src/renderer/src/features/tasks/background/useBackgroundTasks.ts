/** 系统任务页的后台进程投影；只复用 Host system IPC，不依赖任何可选 Mod。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SystemBackgroundTaskRecord } from '@velaros/ipc'

import { isEmpty } from '@velaros-ai/velaros/core'

import { rendererIpc } from '@/ipc'

interface UseBackgroundTasksOptions {
  /** 跨进程回来的错误原样交给调用方，由它按界面语言翻译。 */
  onError: (error: unknown) => void
  sessionIds: string[]
}

interface UseBackgroundTasksReturn {
  tasks: SystemBackgroundTaskRecord[]
  loading: boolean
  refresh: () => Promise<void>
  terminate: (task: SystemBackgroundTaskRecord, force?: boolean) => Promise<boolean>
}

export function useBackgroundTasks({
  onError,
  sessionIds,
}: UseBackgroundTasksOptions): UseBackgroundTasksReturn {
  const [tasks, setTasks] = useState<SystemBackgroundTaskRecord[]>([])
  const [loading, setLoading] = useState(true)
  const mounted = useRef(true)
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError

  const refresh = useCallback(async (): Promise<void> => {
    if (isEmpty(sessionIds)) {
      if (mounted.current) {
        setTasks([])
        setLoading(false)
      }
      return
    }

    const result = await rendererIpc.chat.listBackgroundTasks(sessionIds, {
      limit: 100,
      onlyRunning: true,
    })
    if (!mounted.current) return
    if (result.ok) setTasks(result.data)
    else onErrorRef.current(result.error)
    setLoading(false)
  }, [sessionIds])

  useEffect(() => {
    mounted.current = true
    void refresh()
    const unsubscribe = rendererIpc.chat.onBackgroundTasksChanged(() => {
      void refresh()
    })
    return () => {
      mounted.current = false
      unsubscribe()
    }
  }, [refresh])

  const terminate = useCallback(
    async (task: SystemBackgroundTaskRecord, force = false): Promise<boolean> => {
      const result = await rendererIpc.chat.terminateBackgroundTask(task.sessionId ?? '', task.id, {
        force,
      })
      if (!result.ok) {
        onErrorRef.current(result.error)
        return false
      }
      await refresh()
      return true
    },
    [refresh]
  )

  return { tasks, loading, refresh, terminate }
}
