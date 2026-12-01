/** 主进程拥有本机计划与运行记录。 */
export interface ScheduledTaskDraft {
  name: string
  prompt: string
  workflow: 'compose' | 'review'
  enabled: boolean
  schedule: {
    /** ISO 当地日期时间，按设备时区计算。 */
    start: string
    frequency: 'once' | 'daily' | 'weekly'
  }
}

export interface ScheduledTask extends ScheduledTaskDraft {
  id: string
  nextAt: Nullable<number>
}

export interface ScheduledTaskRun {
  id: string
  taskId: string
  trigger: 'scheduled' | 'manual'
  dueAt: number
  startedAt: number
  finishedAt?: number
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
  text?: string
}

export interface ScheduledTaskSnapshot {
  tasks: ScheduledTask[]
  runs: ScheduledTaskRun[]
}

export type ScheduledTaskCommand =
  | { action: 'save'; id?: string; draft: ScheduledTaskDraft }
  | { action: 'enable' | 'pause' | 'run' | 'cancel' | 'delete'; id: string }
