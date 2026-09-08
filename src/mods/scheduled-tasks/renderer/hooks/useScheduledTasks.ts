/**
 * useScheduledTasks — 定时任务 CRUD + 运行历史的数据 hook。
 *
 * 通过新的 rendererIpc.scheduler 通道组读写，并订阅 Scheduler_TasksChanged 自动刷新。
 * 所有写操作返回 boolean 表示成功与否，失败时通过 onError 回调上抛人类可读信息。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppError } from '@velaros-ai/core/error'

import type { ScheduledTask } from '@velaros/ipc'
import {
  type ScheduledTaskCreateInput,
  type ScheduledTaskRun,
  type ScheduledTaskUpdateInput,
} from '@velaros/ipc'

import { rendererIpc } from '@/ipc'

interface UseScheduledTasksOptions {
  onError: (message: string) => void
}

interface UseScheduledTasksReturn {
  tasks: ScheduledTask[]
  loading: boolean
  refresh: () => Promise<void>
  createTask: (input: ScheduledTaskCreateInput) => Promise<boolean>
  updateTask: (input: ScheduledTaskUpdateInput) => Promise<boolean>
  deleteTask: (id: string) => Promise<boolean>
  runNow: (id: string) => Promise<boolean>
  terminateRun: (id: string) => Promise<boolean>
  listRuns: (taskId: string, limit?: number) => Promise<ScheduledTaskRun[]>
}

export function useScheduledTasks({ onError }: UseScheduledTasksOptions): UseScheduledTasksReturn {
  const [tasks, setTasks] = useState<ScheduledTask[]>([])
  const [runningTaskIds, setRunningTaskIds] = useState<ReadonlySet<string>>(() => new Set())
  const [loading, setLoading] = useState(true)
  const mounted = useRef(true)
  const refreshSequence = useRef(0)
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError

  const refresh = useCallback(async (): Promise<void> => {
    const sequence = ++refreshSequence.current
    const result = await rendererIpc.scheduler.listScheduledTasks()
    if (!mounted.current || sequence !== refreshSequence.current) return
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
    const unsubscribe = rendererIpc.scheduler.onScheduledTasksChanged(() => {
      void refresh()
    })
    return () => {
      mounted.current = false
      unsubscribe()
    }
  }, [refresh])

  const createTask = useCallback(
    async (input: ScheduledTaskCreateInput): Promise<boolean> => {
      const result = await rendererIpc.scheduler.createScheduledTask(input)
      if (!result.ok) {
        onErrorRef.current(AppError.getMessage(result.error))
        return false
      }
      await refresh()
      return true
    },
    [refresh]
  )

  const updateTask = useCallback(
    async (input: ScheduledTaskUpdateInput): Promise<boolean> => {
      const result = await rendererIpc.scheduler.updateScheduledTask(input)
      if (!result.ok) {
        onErrorRef.current(AppError.getMessage(result.error))
        return false
      }
      await refresh()
      return true
    },
    [refresh]
  )

  const deleteTask = useCallback(
    async (id: string): Promise<boolean> => {
      const result = await rendererIpc.scheduler.deleteScheduledTask(id)
      if (!result.ok) {
        onErrorRef.current(AppError.getMessage(result.error))
        return false
      }
      await refresh()
      return true
    },
    [refresh]
  )

  const runNow = useCallback(
    async (id: string): Promise<boolean> => {
      setRunningTaskIds((current) => new Set(current).add(id))
      try {
        const result = await rendererIpc.scheduler.runScheduledTaskNow(id)
        if (!result.ok) {
          onErrorRef.current(AppError.getMessage(result.error))
          return false
        }
        await refresh()
        return true
      } finally {
        setRunningTaskIds((current) => {
          const next = new Set(current)
          next.delete(id)
          return next
        })
      }
    },
    [refresh]
  )

  const terminateRun = useCallback(
    async (id: string): Promise<boolean> => {
      const result = await rendererIpc.scheduler.terminateScheduledTaskRun(id)
      if (!result.ok) {
        onErrorRef.current(AppError.getMessage(result.error))
        return false
      }
      setRunningTaskIds((current) => {
        const next = new Set(current)
        next.delete(id)
        return next
      })
      await refresh()
      return result.data
    },
    [refresh]
  )

  const listRuns = useCallback(
    async (taskId: string, limit?: number): Promise<ScheduledTaskRun[]> => {
      const result = await rendererIpc.scheduler.listScheduledTaskRuns(taskId, limit)
      if (!result.ok) {
        onErrorRef.current(AppError.getMessage(result.error))
        return []
      }
      return result.data
    },
    []
  )

  const tasksWithRuntimeState = tasks.map((task) =>
    runningTaskIds.has(task.id) ? { ...task, running: true } : task
  )

  return {
    tasks: tasksWithRuntimeState,
    loading,
    refresh,
    createTask,
    updateTask,
    deleteTask,
    runNow,
    terminateRun,
    listRuns,
  }
}
