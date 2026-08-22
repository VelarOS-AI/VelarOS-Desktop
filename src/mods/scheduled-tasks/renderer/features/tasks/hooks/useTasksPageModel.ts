/** 定时任务 Mod 页面级 view-model；不再反向拥有 Host 的后台任务。 */
import { useCallback } from 'react'
import { useScheduledTasks } from '@mods/scheduled-tasks/renderer/hooks/useScheduledTasks'

import type {
  ScheduledTaskCreateInput,
  ScheduledTaskRun,
  ScheduledTaskUpdateInput,
} from '@velaros/ipc'
import type { ScheduledTask } from '@velaros/ipc'

import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'

export interface ScheduledTasksPageModel {
  tasks: ScheduledTask[]
  loading: boolean
  createTask: (input: ScheduledTaskCreateInput) => Promise<boolean>
  updateTask: (input: ScheduledTaskUpdateInput) => Promise<boolean>
  deleteTask: (id: string) => Promise<boolean>
  runNow: (id: string) => Promise<boolean>
  terminateRun: (id: string) => Promise<boolean>
  listRuns: (taskId: string, limit?: number) => Promise<ScheduledTaskRun[]>
}

export function useScheduledTasksPageModel(): ScheduledTasksPageModel {
  const { messageLatest } = useStableGlobalMessageTranslate()

  const reportError = useCallback(
    (message: string): void => {
      messageLatest.current.error({
        title: message,
        showClose: true,
      })
    },
    [messageLatest]
  )

  const scheduled = useScheduledTasks({ onError: reportError })

  return {
    tasks: scheduled.tasks,
    loading: scheduled.loading,
    createTask: scheduled.createTask,
    updateTask: scheduled.updateTask,
    deleteTask: scheduled.deleteTask,
    runNow: scheduled.runNow,
    terminateRun: scheduled.terminateRun,
    listRuns: scheduled.listRuns,
  }
}
