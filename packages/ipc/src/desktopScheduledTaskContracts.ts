import type { AppLocale } from './protocol'

/** 主进程拥有本机计划与运行记录。 */
export type ScheduledTaskReadiness =
  | 'trial-required'
  | 'trial-running'
  | 'workflow-building'
  | 'ready'
  | 'paused'

export interface ScheduledTaskWorkflow {
  version: number
  sourceTrialRunId: string
  generatedAt: number
  summary: string
  steps: string[]
  successCriteria: string[]
  blockedConditions: string[]
  outputContract: string
}

export interface ScheduledTaskDraft {
  name: string
  prompt: string
  locale?: AppLocale
  schedule: {
    /** ISO 当地日期时间，按设备时区计算。 */
    start: string
    frequency: 'once' | 'daily' | 'weekly'
    /** 每周可选多天，0 为周日。未指定时按起始日。 */
    weekdays?: number[]
  }
}

export interface ScheduledTask extends ScheduledTaskDraft {
  id: string
  enabled: boolean
  nextAt: Nullable<number>
  readiness: ScheduledTaskReadiness
  workflow: Nullable<ScheduledTaskWorkflow>
}

export interface ScheduledTaskRun {
  id: string
  taskId: string
  /** 领取时的用户任务内容，不含运行时追加的指令和工作流。 */
  prompt?: string
  trigger: 'trial' | 'scheduled' | 'manual'
  dueAt: number
  startedAt: number
  finishedAt?: number
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
  text?: string
  workflowVersion?: number
}

export interface ScheduledTaskSnapshot {
  tasks: ScheduledTask[]
  runs: ScheduledTaskRun[]
}

export type ScheduledTaskCommand =
  | { action: 'save'; id?: string; draft: ScheduledTaskDraft }
  | { action: 'enable' | 'pause' | 'trial' | 'run' | 'cancel' | 'delete'; id: string }
