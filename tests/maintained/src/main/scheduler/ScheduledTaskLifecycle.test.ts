import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ScheduledTask, ScheduledTaskRun, ScheduledTaskRunTranscript } from '@velaros/ipc'
import type { ScheduledTaskStore } from '@mods/scheduled-tasks/main/runtime/ScheduledTaskRepository'
import { ScheduledTaskRepository } from '@mods/scheduled-tasks/main/runtime/ScheduledTaskRepository'
import { ScheduledTaskService } from '@mods/scheduled-tasks/main/runtime/ScheduledTaskService'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function store(): ScheduledTaskStore {
  const tasks = new Map<string, ScheduledTask>()
  const runs = new Map<string, ScheduledTaskRun>()
  return {
    listTasks: () => [...tasks.values()],
    getTask: (id) => tasks.get(id) ?? null,
    upsertTask: (task) => { tasks.set(task.id, task) },
    deleteTask: (id) => {
      tasks.delete(id)
      for (const run of runs.values()) if (run.taskId === id) runs.delete(run.id)
    },
    recordRun: (run) => { runs.set(run.id, run); return { status: 'committed' } },
    listRuns: (id, limit) => [...runs.values()].filter((run) => run.taskId === id)
      .sort((a, b) => b.startedAt - a.startedAt).slice(0, limit),
  }
}

function task(id: string): ScheduledTask {
  return {
    id, name: id, prompt: 'perform the configured operation', enabled: true,
    schedule: { kind: 'interval', everyMs: 60_000 }, workspaceRoot: null,
    nextRunAt: 1, lastRunAt: null, lastRunStatus: null, createdAt: 0, updatedAt: 0,
  }
}

const authenticated = { authenticated: true, assertAuthenticated: () => undefined }

void test('pausing a scheduler invalidates the pending due batch even if it is started again', async () => {
  const repository = store()
  repository.upsertTask(task('first'))
  repository.upsertTask(task('second'))
  const first = deferred<{ status: 'skipped' }>()
  const seen: string[] = []
  const service = new ScheduledTaskService(repository, {
    run: async (scheduled) => {
      seen.push(scheduled.id)
      return scheduled.id === 'first' ? first.promise : { status: 'success' }
    },
  }, { now: () => 10, sessionAccess: authenticated })
  try {
    const batch = service.runDueTasks()
    assert.deepEqual(seen, ['first'])
    service.pause('Mod disabled')
    service.start()
    first.resolve({ status: 'skipped' })
    await batch
    assert.deepEqual(seen, ['first'])
    await service.runDueTasks()
    assert.deepEqual(seen, ['first', 'second'])
  } finally {
    service.stop()
  }
})

void test('restart exposes an interrupted run and pauses automatic replay of its unfinished occurrence', async () => {
  const repository = store()
  repository.upsertTask(task('first'))
  repository.recordRun({
    id: 'before-crash', taskId: 'first', startedAt: 2, finishedAt: null,
    status: 'failed', detail: null,
  })
  let executions = 0
  const service = new ScheduledTaskService(repository, {
    run: async () => { executions++; return { status: 'success' } },
  }, { now: () => 10, sessionAccess: authenticated })
  try {
    await service.runDueTasks()
    assert.equal(executions, 0)
    assert.equal(service.getTask('first').enabled, false)
    assert.equal(service.getTask('first').nextRunAt, null)
    const interrupted = service.listRuns('first').find((run) => run.id === 'before-crash')!
    assert.equal(interrupted.status, 'interrupted')
    assert.match(interrupted.detail ?? '', /最终状态.*未确认/u)
    assert.equal(interrupted.finishedAt, null)
    await service.runNow('first')
    assert.equal(executions, 1)
  } finally {
    service.stop()
  }
})

void test('paused and stopped schedulers reject manual starts and do not start a new due batch', async () => {
  const repository = store()
  repository.upsertTask(task('first'))
  let executions = 0
  const service = new ScheduledTaskService(repository, {
    run: async () => { executions++; return { status: 'success' } },
  }, { now: () => 10, sessionAccess: authenticated })
  service.pause()
  await assert.rejects(service.runNow('first'), { code: 'UNAVAILABLE' })
  assert.deepEqual(await service.runDueTasks(), [])
  service.start()
  await service.runNow('first')
  assert.equal(executions, 1)
  service.stop()
  service.start()
  await assert.rejects(service.runNow('first'), { code: 'UNAVAILABLE' })
  assert.equal(executions, 1)
})

void test('disabling a waiting task prevents its later admission from the same due batch', async () => {
  const repository = store()
  repository.upsertTask(task('first'))
  repository.upsertTask(task('second'))
  const first = deferred<{ status: 'success' }>()
  const seen: string[] = []
  const service = new ScheduledTaskService(repository, {
    run: async (scheduled) => { seen.push(scheduled.id); return first.promise },
  }, { now: () => 10, sessionAccess: authenticated })
  try {
    const batch = service.runDueTasks()
    service.updateTask({ id: 'second', enabled: false })
    first.resolve({ status: 'success' })
    await batch
    assert.deepEqual(seen, ['first'])
  } finally {
    service.stop()
  }
})

void test('deletion aborts and waits for actual settlement while duplicate triggers remain excluded', async () => {
  const repository = store()
  repository.upsertTask(task('first'))
  const outcome = deferred<{ status: 'skipped' }>()
  let executions = 0
  let signal: AbortSignal | undefined
  const service = new ScheduledTaskService(repository, {
    run: async (_task, executionSignal) => {
      executions++
      signal = executionSignal
      return outcome.promise
    },
  }, { now: () => 10, sessionAccess: authenticated })
  try {
    const running = service.runNow('first')
    assert.equal(service.listRuns('first')[0]?.status, 'running')
    assert.equal((await service.runNow('first')).status, 'skipped')
    let deleted = false
    const deleting = service.deleteTask('first').then(() => { deleted = true })
    await Promise.resolve()
    assert.equal(signal?.aborted, true)
    assert.equal(deleted, false)
    assert.equal((await service.runNow('first')).status, 'skipped')
    assert.equal(executions, 1)
    outcome.resolve({ status: 'skipped' })
    await Promise.all([running, deleting])
    assert.equal(repository.getTask('first'), null)
    assert.deepEqual(service.listRuns('first'), [])
  } finally {
    service.stop()
  }
})

void test('an interrupted history remains stable across restarts and does not undo explicit reenabling', async () => {
  const repository = store()
  repository.upsertTask(task('first'))
  repository.recordRun({
    id: 'before-crash', taskId: 'first', startedAt: 2, finishedAt: null,
    status: 'running', detail: null,
  })
  const service = new ScheduledTaskService(repository, {
    run: async () => ({ status: 'success' }),
  }, { now: () => 10, sessionAccess: authenticated })
  await service.runDueTasks()
  service.updateTask({ id: 'first', enabled: true })
  service.stop()
  let executions = 0
  const restarted = new ScheduledTaskService(repository, {
    run: async () => { executions++; return { status: 'success' } },
  }, { now: () => 60_011, sessionAccess: authenticated })
  try {
    await restarted.runDueTasks()
    assert.equal(executions, 1)
    assert.equal(restarted.getTask('first').enabled, true)
    assert.equal(restarted.listRuns('first').find((run) => run.id === 'before-crash')?.status, 'interrupted')
  } finally {
    restarted.stop()
  }
})

void test('the persisted interrupted run governs replay even when repairing its transcript fails', async () => {
  const repository = store()
  repository.upsertTask(task('first'))
  repository.recordRun({
    id: 'before-crash', taskId: 'first', startedAt: 2, finishedAt: null,
    status: 'failed', detail: null,
  })
  const transcript: ScheduledTaskRunTranscript = {
    version: 1, runId: 'before-crash', taskId: 'first', taskName: 'first', prompt: 'write once',
    status: 'success', startedAt: 2, finishedAt: null, detail: null,
    blocks: [{ kind: 'tool', toolCallId: 'write', toolName: 'write-file', args: { path: 'a' } }],
  }
  const service = new ScheduledTaskService(repository, {
    run: async () => ({ status: 'success' }),
  }, {
    now: () => 10, sessionAccess: authenticated,
    transcriptStore: {
      load: () => transcript, save: () => ({ status: 'not-committed', reason: 'write-failed' }),
      delete: () => undefined, prune: () => undefined,
    },
  })
  try {
    await service.runDueTasks()
    const restored = service.loadRunTranscript('before-crash')!
    assert.equal(restored.status, 'interrupted')
    assert.equal(restored.finishedAt, null)
    assert.deepEqual(restored.blocks, transcript.blocks)
  } finally {
    service.stop()
  }
})

void test('SQLite reads current execution states and historical terminal aliases without losing their meaning', () => {
  const statuses = ['running', 'interrupted', 'succeeded', 'failed', 'aborted']
  const repository = new ScheduledTaskRepository({ databaseProvider: () => ({
    prepare: () => ({ all: () => statuses.map((status, index) => ({
      id: `run-${index}`, task_id: 'first', started_at: index, finished_at: null, status, detail: null,
    })) }),
  }) as never })
  const runs = repository.listRuns('first', 10)
  assert.deepEqual(runs.map((run) => run.status), ['running', 'interrupted', 'success', 'failed', 'skipped'])
  assert.match(runs[4]?.detail ?? '', /终止/u)
})

void test('run settlement preserves a schedule explicitly edited during execution', async () => {
  const repository = store()
  repository.upsertTask(task('first'))
  const outcome = deferred<{ status: 'success' }>()
  let now = 10
  const service = new ScheduledTaskService(repository, { run: async () => outcome.promise }, {
    now: () => now, sessionAccess: authenticated,
  })
  try {
    const running = service.runNow('first')
    now = 20
    const edited = service.updateTask({ id: 'first', schedule: { kind: 'interval', everyMs: 120_000 } })
    now = 90
    outcome.resolve({ status: 'success' })
    await running
    assert.equal(service.getTask('first').nextRunAt, edited.nextRunAt)
    assert.equal(service.getTask('first').lastRunStatus, 'success')
  } finally {
    service.stop()
  }
})

void test('unrelated edits retain the ordinary schedule advancement at execution settlement', async () => {
  const repository = store()
  repository.upsertTask(task('first'))
  const outcome = deferred<{ status: 'success' }>()
  let now = 10
  const service = new ScheduledTaskService(repository, { run: async () => outcome.promise }, {
    now: () => now, sessionAccess: authenticated,
  })
  try {
    const running = service.runNow('first')
    service.updateTask({ id: 'first', name: 'new name' })
    now = 90
    outcome.resolve({ status: 'success' })
    await running
    assert.equal(service.getTask('first').nextRunAt, 60_090)
    assert.equal(service.getTask('first').name, 'new name')
  } finally {
    service.stop()
  }
})

void test('automatic execution publishes admission and settled state after persistence confirmation', async () => {
  const repository = store()
  repository.upsertTask(task('first'))
  const outcome = deferred<{ status: 'success' }>()
  const confirm = deferred<void>()
  const confirming = deferred<void>()
  const service = new ScheduledTaskService(repository, {
    run: async () => ({
      ...await outcome.promise,
      transcriptCommit: { status: 'committed' },
      recovery: { confirmPersisted: async () => { confirming.resolve(); await confirm.promise } },
    }),
  }, { now: () => 10, sessionAccess: authenticated })
  const seen: Array<{ running: boolean; status?: string }> = []
  const unsubscribe = service.subscribeTasksChanged(() => seen.push({
    running: service.getTask('first').running === true, status: service.listRuns('first')[0]?.status,
  }))
  try {
    const batch = service.runDueTasks()
    assert.deepEqual(seen, [{ running: true, status: 'running' }])
    outcome.resolve({ status: 'success' })
    await confirming.promise
    assert.equal(seen.length, 1)
    confirm.resolve()
    await batch
    assert.deepEqual(seen, [
      { running: true, status: 'running' }, { running: false, status: 'success' },
    ])
  } finally {
    unsubscribe()
    service.stop()
  }
})
