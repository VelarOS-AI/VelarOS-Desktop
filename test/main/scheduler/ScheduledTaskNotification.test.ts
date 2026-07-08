import { expect, test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type {
  ScheduledTask,
  ScheduledTaskRun,
  ScheduledTaskRunner,
  SystemNotificationRequest,
  SystemNotificationResult,
} from '@velaros/core/types'

import { ScheduledTaskService } from '../../../src/main/scheduler/ScheduledTaskService'
import type { ScheduledTaskStore } from '../../../src/main/scheduler/ScheduledTaskRepository'

class MemoryScheduledTaskStore implements ScheduledTaskStore {
  public readonly tasks = new Map<string, ScheduledTask>()
  public readonly runs = new Map<string, ScheduledTaskRun[]>()

  public listTasks(): ScheduledTask[] {
    return [...this.tasks.values()]
  }

  public getTask(id: string): Nullable<ScheduledTask> {
    return this.tasks.get(id) ?? null
  }

  public upsertTask(task: ScheduledTask): void {
    this.tasks.set(task.id, { ...task })
  }

  public deleteTask(id: string): void {
    this.tasks.delete(id)
    this.runs.delete(id)
  }

  public recordRun(run: ScheduledTaskRun): void {
    const runs = this.runs.get(run.taskId) ?? []
    const next = runs.filter((entry) => entry.id !== run.id)
    next.push({ ...run })
    this.runs.set(run.taskId, next)
  }

  public listRuns(taskId: string, limit: number): ScheduledTaskRun[] {
    return (this.runs.get(taskId) ?? []).slice(-limit).reverse()
  }
}

function createDueTask(): ScheduledTask {
  return {
    id: 'task-1',
    name: 'Daily check',
    prompt: 'Check repository status',
    schedule: { kind: 'interval', everyMs: 60_000, startAt: 0 },
    space: WorkspaceSpaceKind.System,
    workspaceRoot: null,
    browserUrl: null,
    provider: null,
    model: null,
    reasoningLevel: null,
    promptFeatures: [],
    goalMode: false,
    attachments: [],
    serializedImageAttachments: [],
    enabled: true,
    nextRunAt: 1_000,
    lastRunAt: null,
    lastRunStatus: null,
    createdAt: 0,
    updatedAt: 0,
  }
}

function createService(input: {
  store: MemoryScheduledTaskStore
  runner: ScheduledTaskRunner
  sendNotification: (request: SystemNotificationRequest) => SystemNotificationResult
}) {
  return new ScheduledTaskService(input.store, input.runner, {
    now: () => 2_000,
    idFactory: () => 'run-1',
    tickIntervalMs: 60_000,
    systemNotificationService: {
      send: input.sendNotification,
    },
  } as any)
}

test('notifies after scheduled task run status is recorded', async () => {
  const store = new MemoryScheduledTaskStore()
  store.upsertTask(createDueTask())
  const notifications: Array<{
    request: SystemNotificationRequest
    observedStatus: ScheduledTask['lastRunStatus']
  }> = []
  const service = createService({
    store,
    runner: {
      run: async () => ({ status: 'success' }),
    },
    sendNotification: (request) => {
      notifications.push({
        request,
        observedStatus: store.getTask('task-1')?.lastRunStatus ?? null,
      })
      return { sent: true, suppressedReason: null, message: 'sent' }
    },
  })

  const [run] = await service.runDueTasks()

  expect(run?.status).toBe('success')
  expect(store.getTask('task-1')?.lastRunStatus).toBe('success')
  expect(notifications).toEqual([
    {
      observedStatus: 'success',
      request: {
        source: 'scheduled-task',
        title: 'Scheduled task completed',
        body: 'Daily check',
        urgency: 'normal',
      },
    },
  ])
})

test('notification delivery failure does not change scheduled task run status', async () => {
  const store = new MemoryScheduledTaskStore()
  store.upsertTask(createDueTask())
  const service = createService({
    store,
    runner: {
      run: async () => ({ status: 'success' }),
    },
    sendNotification: () => {
      throw new Error('notification failed')
    },
  })

  const [run] = await service.runDueTasks()

  expect(run?.status).toBe('success')
  expect(store.getTask('task-1')?.lastRunStatus).toBe('success')
})
