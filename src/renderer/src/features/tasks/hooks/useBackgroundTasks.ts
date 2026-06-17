/**
 * useBackgroundTasks — 全局后台任务列表 hook。
 *
 * 复用既有 system IPC：用新增的 listAllBackgroundTasks 拉取不分会话的全部后台任务，
 * 订阅 System_BackgroundTasksChanged 实时刷新，并支持按 taskId 终止（不绑定会话）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'

import { AppError } from '@velaros/core/error'
import type { SystemBackgroundTaskRecord } from '@velaros/core/types'

import { rendererIpc } from '@/ipc'

interface UseBackgroundTasksOptions {
  onError: (message: string) => void
}

export interface UseBackgroundTasksReturn {
  tasks: SystemBackgroundTaskRecord[]
  loading: boolean
  refresh: () => Promise<void>
  terminate: (task: SystemBackgroundTaskRecord, force?: boolean) => Promise<boolean>
}

export function useBackgroundTasks({ onError }: UseBackgroundTasksOptions): UseBackgroundTasksReturn {
  const [tasks, setTasks] = useState<SystemBackgroundTaskRecord[]>([])
  const [loading, setLoading] = useState(true)
  const mounted = useRef(true)
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError

  const refresh = useCallback(async (): Promise<void> => {
    const result = await rendererIpc.chat.listAllBackgroundTasks({ limit: 100 })
    if (!mounted.current) return
    if (result.ok) {
      setTasks(result.data)
    } else {
      onErrorRef.current(AppError.getMessage(result.error))
    }
    setLoading(false)
  }, [])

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
      // 全局视图按 taskId 终止；传空会话 id 以跳过会话归属校验。
      const result = await rendererIpc.chat.terminateBackgroundTask(task.sessionId ?? '', task.id, {
        force,
      })
      if (!result.ok) {
        onErrorRef.current(AppError.getMessage(result.error))
        return false
      }
      await refresh()
      return true
    },
    [refresh]
  )

  return { tasks, loading, refresh, terminate }
}
