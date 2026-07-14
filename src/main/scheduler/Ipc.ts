/**
 * SchedulerIpc — 定时任务相关 IPC 注册适配器。
 *
 * 镜像 {@link MemoryIpc} 的结构：adapter 只声明通道并转发到 {@link ScheduledTaskService}，
 * 业务校验/持久化仍在 service 层。每次 mutation 后向所有窗口广播 Scheduler_TasksChanged，
 * 让 renderer 的任务面板自动刷新。
 */
import { BrowserWindow } from 'electron'

import type {
  GeneratedScheduleRule,
  GenerateScheduleRuleInput,
  ScheduledTask,
  ScheduledTaskCreateInput,
  ScheduledTaskRun,
  ScheduledTaskRunTranscript,
  ScheduledTaskUpdateInput,
} from '@velaros/core/types'
import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../ipc/Base'
import { typedIpc } from '../ipc/TypedIpc'

import type { ScheduledTaskService } from './ScheduledTaskService'
import type { ScheduleRuleGenerator } from './ScheduleRuleGenerator'

class SchedulerIpc extends IpcEndpoint {
  constructor(
    private readonly scheduledTaskService: ScheduledTaskService,
    private readonly scheduleRuleGenerator: ScheduleRuleGenerator
  ) {
    super()
  }

  /** 注册定时任务 CRUD、立即运行和运行历史通道。 */
  protected registerHandlers(): void {
    this.handleResult(
      IpcChannel.Scheduler_ListTasks,
      (): ScheduledTask[] => this.scheduledTaskService.listTasks()
    )
    this.handleResult(
      IpcChannel.Scheduler_GetTask,
      (_event, id: string): ScheduledTask => this.scheduledTaskService.getTask(id)
    )
    this.handleResult(
      IpcChannel.Scheduler_CreateTask,
      (_event, input: ScheduledTaskCreateInput): ScheduledTask => {
        const task = this.scheduledTaskService.createTask(input)
        this.broadcastTasksChanged([task.id])
        return task
      }
    )
    this.handleResult(
      IpcChannel.Scheduler_UpdateTask,
      (_event, input: ScheduledTaskUpdateInput): ScheduledTask => {
        const task = this.scheduledTaskService.updateTask(input)
        this.broadcastTasksChanged([task.id])
        return task
      }
    )
    this.handleResult(
      IpcChannel.Scheduler_DeleteTask,
      (_event, id: string): void => {
        this.scheduledTaskService.deleteTask(id)
        this.broadcastTasksChanged([id])
      }
    )
    this.handleResult(
      IpcChannel.Scheduler_RunNow,
      async (_event, id: string): Promise<ScheduledTaskRun> => {
        const run = await this.scheduledTaskService.runNow(id)
        // 运行会推进 lastRun/nextRun，任务列表需要刷新。
        this.broadcastTasksChanged([id])
        return run
      }
    )
    this.handleResult(
      IpcChannel.Scheduler_TerminateRun,
      (_event, id: string): boolean => {
        const terminated = this.scheduledTaskService.terminateRun(id)
        if (terminated) this.broadcastTasksChanged([id])
        return terminated
      }
    )
    this.handleResult(
      IpcChannel.Scheduler_ListRuns,
      (_event, taskId: string, limit?: number): ScheduledTaskRun[] =>
        this.scheduledTaskService.listRuns(taskId, limit)
    )
    this.handleResult(
      IpcChannel.Scheduler_LoadRunTranscript,
      (_event, runId: string): Nullable<ScheduledTaskRunTranscript> =>
        this.scheduledTaskService.loadRunTranscript(runId)
    )
    this.handleResult(
      IpcChannel.Scheduler_GenerateRule,
      (_event, input: GenerateScheduleRuleInput): Promise<GeneratedScheduleRule> =>
        // 自然语言 → RRULE；生成失败/非时间输入由 generator 内部降级为 unknown。
        this.scheduleRuleGenerator.generate(input)
    )
  }

  /** 向所有打开的窗口广播任务变更，让任务面板刷新。 */
  private broadcastTasksChanged(taskIds: string[]): void {
    const payload = {
      kind: 'velaros.scheduledTasksChanged' as const,
      taskIds,
      changedAt: Date.now(),
    }
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed()) continue
      typedIpc.renderer.send(window.webContents, IpcChannel.Scheduler_TasksChanged, payload)
    }
  }
}

export { SchedulerIpc, SchedulerIpc as SchedulerIpcAdapter }
