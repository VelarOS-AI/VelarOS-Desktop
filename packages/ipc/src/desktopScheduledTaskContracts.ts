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
  readiness: ScheduledTaskReadiness
  workflow: Nullable<ScheduledTaskWorkflow>
}

export interface ScheduledTaskRun {
  id: string
  taskId: string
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
