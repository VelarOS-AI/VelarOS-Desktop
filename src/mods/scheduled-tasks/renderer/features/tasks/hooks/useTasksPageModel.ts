/**
 * useTasksPageModel — 「任务」面板的页面级 view-model。
 *
 * 组合定时任务（scheduler IPC）与后台任务（system IPC）两个数据 hook，
 * 把错误通过全局消息条上抛，并向 presentation 暴露统一的动作接口。
 */
import { useCallback, useMemo } from 'react'
import { useScheduledTasks } from '@mods/scheduled-tasks/renderer/hooks/useScheduledTasks'
import type { SystemBackgroundTaskRecord } from '@velaros-ai/system/contracts'

import type {
  ScheduledTaskCreateInput,
  ScheduledTaskRun,
  ScheduledTaskUpdateInput,
} from '@velaros/ipc'
import type { ScheduledTask } from '@velaros/ipc'

import { useChatSessionList } from '@hooks/chat/runtime/hooks/useChat'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'

import { getSidebarBackgroundTaskSessionIds } from '../models/backgroundTaskPresentation'

import { useBackgroundTasks } from './useBackgroundTasks'

export interface TasksPageModel {
  scheduled: {
    tasks: ScheduledTask[]
    loading: boolean
    createTask: (input: ScheduledTaskCreateInput) => Promise<boolean>
    updateTask: (input: ScheduledTaskUpdateInput) => Promise<boolean>
    deleteTask: (id: string) => Promise<boolean>
    runNow: (id: string) => Promise<boolean>
    terminateRun: (id: string) => Promise<boolean>
    listRuns: (taskId: string, limit?: number) => Promise<ScheduledTaskRun[]>
  }
  background: {
    tasks: SystemBackgroundTaskRecord[]
    loading: boolean
    refresh: () => Promise<void>
    terminate: (task: SystemBackgroundTaskRecord, force?: boolean) => Promise<boolean>
  }
}

export function useTasksPageModel(): TasksPageModel {
  const { messageLatest } = useStableGlobalMessageTranslate()
  const chatSessionList = useChatSessionList()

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
  const backgroundTaskSessionIds = useMemo(
    () => getSidebarBackgroundTaskSessionIds(chatSessionList.folderGroups),
    [chatSessionList.folderGroups]
  )
  const background = useBackgroundTasks({
    onError: reportError,
    sessionIds: backgroundTaskSessionIds,
  })

  return {
    scheduled: {
      tasks: scheduled.tasks,
      loading: scheduled.loading,
      createTask: scheduled.createTask,
      updateTask: scheduled.updateTask,
      deleteTask: scheduled.deleteTask,
      runNow: scheduled.runNow,
      terminateRun: scheduled.terminateRun,
      listRuns: scheduled.listRuns,
    },
    background: {
      tasks: background.tasks,
      loading: background.loading,
      refresh: background.refresh,
      terminate: background.terminate,
    },
  }
}
