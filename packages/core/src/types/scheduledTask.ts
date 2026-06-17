/**
 * 定时任务（Scheduled Task）类型。
 *
 * 一条定时任务 = 一个持久化的触发定义：到点时按 `prompt` 在指定工作区起一轮 agent 执行。
 * Phase 1 调度支持「固定间隔」与「每天定点」两种 schedule；cron 表达式留待后续。
 */

/** 固定间隔触发：每 `everyMs` 毫秒一次。 */
export interface ScheduledTaskIntervalSchedule {
  kind: 'interval'
  /** 触发间隔（毫秒），必须为正。 */
  everyMs: number
}

/** 每天定点触发：本地时间每天 `minuteOfDay`（0–1439）分钟处一次。 */
export interface ScheduledTaskDailySchedule {
  kind: 'daily'
  /** 自本地午夜起的分钟数，0–1439。 */
  minuteOfDay: number
}

export type ScheduledTaskSchedule =
  | ScheduledTaskIntervalSchedule
  | ScheduledTaskDailySchedule

export type ScheduledTaskScheduleKind = ScheduledTaskSchedule['kind']

/** 单次触发的结果状态。 */
export type ScheduledTaskRunStatus = 'success' | 'failed' | 'skipped'

export interface ScheduledTask {
  id: string
  name: string
  /** 到点时作为用户消息发起 agent 执行的提示词。 */
  prompt: string
  schedule: ScheduledTaskSchedule
  /** 关联的工作区根目录；为空表示无项目上下文。 */
  workspaceRoot: Nullable<string>
  enabled: boolean
  /** 下次预计触发的毫秒时间戳；禁用时为 null。 */
  nextRunAt: Nullable<number>
  /** 上次实际触发的毫秒时间戳。 */
  lastRunAt: Nullable<number>
  lastRunStatus: Nullable<ScheduledTaskRunStatus>
  createdAt: number
  updatedAt: number
}

export interface ScheduledTaskRun {
  id: string
  taskId: string
  startedAt: number
  finishedAt: Nullable<number>
  status: ScheduledTaskRunStatus
  /** 失败原因或跳过说明。 */
  detail: Nullable<string>
}

export interface ScheduledTaskCreateInput {
  name: string
  prompt: string
  schedule: ScheduledTaskSchedule
  workspaceRoot?: Nullable<string>
  enabled?: boolean
}

export interface ScheduledTaskUpdateInput {
  id: string
  name?: string
  prompt?: string
  schedule?: ScheduledTaskSchedule
  workspaceRoot?: Nullable<string>
  enabled?: boolean
}

/**
 * 触发器抽象：服务到点时把任务交给它执行，返回结果状态。
 * 具体如何起 agent 执行由宿主在 bootstrap 注入，便于服务层独立单测。
 */
export interface ScheduledTaskRunner {
  run: (
    task: ScheduledTask,
    signal: AbortSignal
  ) => Promise<{ status: ScheduledTaskRunStatus; detail?: string }>
}

/** 定时任务发生增删改/触发后向 renderer 广播的事件，UI 据此刷新列表。 */
export interface ScheduledTasksChangedEvent {
  kind: 'velaros.scheduledTasksChanged'
  /** 受影响的任务 id（可为空，表示批量变更需整表刷新）。 */
  taskIds: string[]
  changedAt: number
}
