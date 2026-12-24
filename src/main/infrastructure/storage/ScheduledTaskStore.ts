import { readFile, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

import { AppError } from '@velaros-ai/velaros/core/error'

import type {
  ScheduledTaskDraft,
  ScheduledTaskReadiness,
  ScheduledTaskRun,
  ScheduledTaskWorkflow,
} from '@velaros/ipc'
import { z } from 'zod'

import { writeJsonFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'

const ProjectPath = z.string().refine(isAbsolute)

/** 保存后项目可能被移动或替换。无人值守执行不得静默丢掉项目绑定。 */
export async function checkScheduledProject(root: string): Promise<void> {
  if (!(await stat(ProjectPath.parse(root))).isDirectory())
    throw new AppError('UNAVAILABLE', 'Scheduled task project is not a directory')
}

const WorkflowSchema = z.object({
  version: z.number().int().positive(),
  sourceTrialRunId: z.string().min(1),
  generatedAt: z.number().finite(),
  summary: z.string().min(1),
  steps: z.array(z.string().min(1)),
  successCriteria: z.array(z.string().min(1)),
  blockedConditions: z.array(z.string().min(1)),
  outputContract: z.string().min(1),
})
const ReadinessSchema = z.enum([
  'trial-required',
  'trial-running',
  'workflow-building',
  'ready',
  'paused',
])

export interface ScheduledTaskEntry extends ScheduledTaskDraft {
  id: string
  enabled: boolean
  after: number
  /** 宿主在用户确认创建草稿时固定的项目，未归属项目的计划只在桌面管理。 */
  projectRoot?: string
  readiness: ScheduledTaskReadiness
  workflow: Nullable<ScheduledTaskWorkflow>
}

export interface ScheduledTaskState {
  tasks: ScheduledTaskEntry[]
  runs: ScheduledTaskRun[]
}

/** 计划游标和已经领取的运行在同一文件中原子提交。 */
export class ScheduledTaskStore {
  public constructor(private readonly path: string) {}

  public async read(): Promise<ScheduledTaskState> {
    try {
      const state = JSON.parse(await readFile(this.path, 'utf8')) as {
        tasks?: Array<Partial<ScheduledTaskEntry> & ScheduledTaskDraft>
        runs?: ScheduledTaskRun[]
      }
      return {
        tasks: (state.tasks ?? []).map((task) => {
          const workflow = WorkflowSchema.safeParse(task.workflow).data ?? null
          const readiness = ReadinessSchema.safeParse(task.readiness).data ?? 'trial-required'
          return {
            ...(task.projectRoot !== undefined
              ? { projectRoot: ProjectPath.parse(task.projectRoot) }
              : {}),
            name: task.name ?? '',
            prompt: task.prompt ?? '',
            locale: task.locale,
            enabled: task.enabled === true && readiness === 'ready' && workflow !== null,
            schedule: task.schedule!,
            id: task.id!,
            after: task.after ?? Date.now(),
            readiness: workflow ? readiness : 'trial-required',
            workflow,
          }
        }),
        runs: state.runs ?? [],
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      return { tasks: [], runs: [] }
    }
  }

  public write(state: ScheduledTaskState): Promise<void> {
    return writeJsonFileAtomically(this.path, state, { mode: 0o600 })
  }
}
