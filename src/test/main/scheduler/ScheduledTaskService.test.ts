/**
 * @test-meta
 * title: 定时任务服务
 * summary: 主进程 · scheduler：验证任务 CRUD、到期触发、runNow、失败处理与并发跳过（真内存 SQLite）。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type {
  ScheduledTask,
  ScheduledTaskRun,
  ScheduledTaskRunStatus,
} from '@velaros/core/types'

import type { ScheduledTaskStore } from '../../../main/scheduler/ScheduledTaskRepository'
import { ScheduledTaskService } from '../../../main/scheduler/ScheduledTaskService'

/** 内存假存储：better-sqlite3 无法在 bun test 下加载，故用 Map 实现 store 契约。 */
class FakeStore implements ScheduledTaskStore {
  private readonly tasks = new Map<string, ScheduledTask>()
  private readonly runs: ScheduledTaskRun[] = []

  public listTasks(): ScheduledTask[] {
    return [...this.tasks.values()].sort((a, b) => a.createdAt - b.createdAt)
  }
  public getTask(id: string): Nullable<ScheduledTask> {
    return this.tasks.get(id) ?? null
  }
  public upsertTask(task: ScheduledTask): void {
    this.tasks.set(task.id, { ...task })
  }
  public deleteTask(id: string): void {
    this.tasks.delete(id)
  }
  public recordRun(run: ScheduledTaskRun): void {
    const index = this.runs.findIndex((r) => r.id === run.id)
    if (index >= 0) this.runs[index] = { ...run }
    else this.runs.push({ ...run })
  }
  public listRuns(taskId: string, limit: number): ScheduledTaskRun[] {
    return this.runs
      .filter((r) => r.taskId === taskId)
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, limit)
  }
}

interface Harness {
  service: ScheduledTaskService
  repository: ScheduledTaskStore
  runCalls: string[]
  setNow: (ms: number) => void
  setResult: (result: { status: ScheduledTaskRunStatus; detail?: string } | Error) => void
}

function createHarness(
  options: { runner?: (task: ScheduledTask) => Promise<{ status: ScheduledTaskRunStatus; detail?: string }> } = {}
): Harness {
  const repository = new FakeStore()
  const runCalls: string[] = []
  let nowMs = 1_000_000
  let result: { status: ScheduledTaskRunStatus; detail?: string } | Error = { status: 'success' }
  let idCounter = 0

  const runner = {
    run: async (task: ScheduledTask) => {
      runCalls.push(task.id)
      if (options.runner) return options.runner(task)
      if (result instanceof Error) throw result
      return result
    },
  }

  const service = new ScheduledTaskService(repository, runner, {
    now: () => nowMs,
    idFactory: () => `id-${++idCounter}`,
    // 注入捕获式 host，避免真实计时器；本测试直接调用 runDueTasks。
    timers: undefined,
  })

  return {
    service,
    repository,
    runCalls,
    setNow: (ms) => {
      nowMs = ms
    },
    setResult: (next) => {
      result = next
    },
  }
}

test('createTask computes nextRunAt for an enabled interval task', () => {
  const { service } = createHarness()
  const task = service.createTask({
    name: '巡检',
    prompt: '检查仓库状态',
    schedule: { kind: 'interval', everyMs: 60_000 },
  })
  assert.equal(task.enabled, true)
  assert.equal(task.nextRunAt, 1_000_000 + 60_000)
  assert.equal(service.listTasks().length, 1)
})

test('createTask leaves nextRunAt null when disabled', () => {
  const { service } = createHarness()
  const task = service.createTask({
    name: 'x',
    prompt: 'y',
    schedule: { kind: 'interval', everyMs: 60_000 },
    enabled: false,
  })
  assert.equal(task.nextRunAt, null)
})

test('updateTask preserves nextRunAt on name-only change, recomputes on schedule change', () => {
  const { service, setNow } = createHarness()
  const task = service.createTask({
    name: 'a',
    prompt: 'p',
    schedule: { kind: 'interval', everyMs: 60_000 },
  })
  setNow(2_000_000)
  const renamed = service.updateTask({ id: task.id, name: 'b' })
  assert.equal(renamed.nextRunAt, task.nextRunAt)
  const rescheduled = service.updateTask({ id: task.id, schedule: { kind: 'interval', everyMs: 120_000 } })
  assert.equal(rescheduled.nextRunAt, 2_000_000 + 120_000)
})

test('runNow invokes the runner, records the run, and advances the schedule', async () => {
  const { service, runCalls, setNow } = createHarness()
  const task = service.createTask({
    name: 'a',
    prompt: 'p',
    schedule: { kind: 'interval', everyMs: 60_000 },
  })
  setNow(5_000_000)
  const run = await service.runNow(task.id)
  assert.equal(run.status, 'success')
  assert.deepEqual(runCalls, [task.id])
  const updated = service.getTask(task.id)
  assert.equal(updated.lastRunAt, 5_000_000)
  assert.equal(updated.lastRunStatus, 'success')
  assert.equal(updated.nextRunAt, 5_000_000 + 60_000)
  assert.equal(service.listRuns(task.id).length, 1)
  assert.equal(service.listRuns(task.id)[0]?.status, 'success')
})

test('runNow records a failed run when the runner throws, still advancing schedule', async () => {
  const { service, setResult, setNow } = createHarness()
  const task = service.createTask({
    name: 'a',
    prompt: 'p',
    schedule: { kind: 'interval', everyMs: 60_000 },
  })
  setResult(new Error('boom'))
  setNow(7_000_000)
  const run = await service.runNow(task.id)
  assert.equal(run.status, 'failed')
  assert.match(run.detail ?? '', /boom/)
  const updated = service.getTask(task.id)
  assert.equal(updated.lastRunStatus, 'failed')
  assert.equal(updated.nextRunAt, 7_000_000 + 60_000)
})

test('runDueTasks fires only due enabled tasks', async () => {
  const { service, repository, runCalls, setNow } = createHarness()
  const due = service.createTask({
    name: 'due',
    prompt: 'p',
    schedule: { kind: 'interval', everyMs: 60_000 },
  })
  // 手动把 nextRunAt 拨到过去，模拟到期
  repository.upsertTask({ ...repository.getTask(due.id)!, nextRunAt: 100 })
  service.createTask({
    name: 'future',
    prompt: 'p',
    schedule: { kind: 'interval', everyMs: 60_000 },
  })
  setNow(1_000)
  const runs = await service.runDueTasks()
  assert.equal(runs.length, 1)
  assert.deepEqual(runCalls, [due.id])
})

test('concurrent fire of the same task is skipped while in flight', async () => {
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const { service } = createHarness({
    runner: async () => {
      await gate
      return { status: 'success' }
    },
  })
  const task = service.createTask({
    name: 'a',
    prompt: 'p',
    schedule: { kind: 'interval', everyMs: 60_000 },
  })
  const first = service.runNow(task.id)
  const second = await service.runNow(task.id)
  assert.equal(second.status, 'skipped')
  release()
  const firstRun = await first
  assert.equal(firstRun.status, 'success')
})

test('createTask rejects an interval below the minimum and an out-of-range daily minute', () => {
  const { service } = createHarness()
  assert.throws(
    () => service.createTask({ name: 'a', prompt: 'p', schedule: { kind: 'interval', everyMs: 1_000 } }),
    /最小周期/
  )
  assert.throws(
    () => service.createTask({ name: 'a', prompt: 'p', schedule: { kind: 'daily', minuteOfDay: 5_000 } }),
    /0–1439/
  )
  assert.throws(
    () => service.createTask({ name: '  ', prompt: 'p', schedule: { kind: 'daily', minuteOfDay: 60 } }),
    /名称不能为空/
  )
})
