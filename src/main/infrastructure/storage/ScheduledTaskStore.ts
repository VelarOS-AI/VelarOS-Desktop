import { readFile } from 'node:fs/promises'

import type { ScheduledTaskDraft, ScheduledTaskRun } from '@velaros/ipc'

import { writeJsonFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'

export interface ScheduledTaskEntry extends ScheduledTaskDraft {
  id: string
  after: number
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
      return JSON.parse(await readFile(this.path, 'utf8')) as ScheduledTaskState
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      return { tasks: [], runs: [] }
    }
  }

  public write(state: ScheduledTaskState): Promise<void> {
    return writeJsonFileAtomically(this.path, state, { mode: 0o600 })
  }
}
