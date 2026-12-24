import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'

import type { ScheduledTaskDraft } from '@velaros/ipc'

import { ScheduledTaskService } from '../../../../../src/main/application/services/ScheduledTaskService'
import { nextScheduledOccurrence } from '../../../../../src/shared/ScheduledTaskSchedule'
import { TestFeatureActivation } from '../../../../fixtures/builtinFeatures'

const draft: ScheduledTaskDraft = {
  name: 'Release note',
  prompt: 'Draft a release note.',
  locale: 'en-US',
  schedule: { start: '2099-11-15T13:30', frequency: 'once' },
}

async function waitFor(status: string, service: ScheduledTaskService) {
  for (let attempt = 0; attempt < 100; ++attempt) {
    const { runs } = await service.list()
    if (runs[0]?.status === status) return runs[0]
    await setTimeout(10)
  }
  assert.fail(`Missing scheduled run status: ${status}`)
}

void test('daily and weekly plans retain the local start time', () => {
  const start = '2030-03-09T13:30'
  const after = new Date('2030-03-10T13:45').getTime()
  assert.equal(nextScheduledOccurrence({ start, frequency: 'once' }, after), null)
  assert.equal(
    nextScheduledOccurrence({ start, frequency: 'daily' }, after),
    new Date('2030-03-11T13:30').getTime()
  )
  assert.equal(
    nextScheduledOccurrence({ start, frequency: 'weekly' }, after),
    new Date('2030-03-16T13:30').getTime()
  )
})

void test('scheduler persists a claim, prevents duplicate runs, cancels and coalesces a missed trigger', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-scheduled-'))
  const path = join(dir, 'tasks.json')
  const notified = Promise.withResolvers<void>()
  const service = new ScheduledTaskService({
    path,
    changed() {},
    async run(_task, _runId, signal) {
      const stored = JSON.parse(await readFile(path, 'utf8'))
      assert.equal(stored.runs[0].status, 'running')
      notified.resolve()
      await setTimeout(5000, undefined, { signal })
      return 'Unexpected'
    },
    async buildWorkflow(_task, trialRun) {
      return {
        version: 1,
        sourceTrialRunId: trialRun.id,
        generatedAt: Date.now(),
        summary: 'Release note workflow',
        steps: ['Draft the release note.'],
        successCriteria: ['Return a completed release note.'],
        blockedConditions: ['Missing release information.'],
        outputContract: 'Markdown release note',
      }
    },
  })
  t.after(async () => {
    await service.close()
    await rm(dir, { recursive: true, force: true })
  })
  await service.command({ action: 'save', draft })
  const [task] = (await service.list()).tasks
  assert.equal((await service.list()).tasks[0].nextAt, null)
  await service.command({ action: 'trial', id: task.id })
  await notified.promise
  await assert.rejects(service.command({ action: 'trial', id: task.id }), /正在运行/)
  await service.command({ action: 'cancel', id: task.id })
  await waitFor('cancelled', service)
  await service.close()

  const stored = JSON.parse(await readFile(path, 'utf8'))
  stored.runs[0].status = 'running'
  stored.runs[0].trigger = 'scheduled'
  stored.tasks[0].schedule = { start: '2020-11-15T13:30', frequency: 'daily' }
  stored.tasks[0].after = new Date('2020-11-15T00:00').getTime()
  stored.tasks[0].enabled = true
  stored.tasks[0].readiness = 'ready'
  stored.tasks[0].workflow = {
    version: 1,
    sourceTrialRunId: 'trial-1',
    generatedAt: Date.now(),
    summary: 'Release note workflow',
    steps: ['Draft the release note.'],
    successCriteria: ['Return a completed release note.'],
    blockedConditions: ['Missing release information.'],
    outputContract: 'Markdown release note',
  }
  await writeFile(path, JSON.stringify(stored))

  const restored = new ScheduledTaskService({
    path,
    changed() {},
    async run() {
      return 'Persistent verified result'
    },
    async buildWorkflow(_task, trialRun) {
      return {
        version: 1,
        sourceTrialRunId: trialRun.id,
        generatedAt: Date.now(),
        summary: 'Release note workflow',
        steps: ['Draft the release note.'],
        successCriteria: ['Return a completed release note.'],
        blockedConditions: ['Missing release information.'],
        outputContract: 'Markdown release note',
      }
    },
  })
  t.after(() => restored.close())
  try {
    const outcome = await waitFor('completed', restored)
    const snapshot = await restored.list()
    assert.equal(outcome.trigger, 'scheduled')
    assert.equal(outcome.text, 'Persistent verified result')
    assert.equal(snapshot.runs[1].status, 'interrupted')
    assert.equal(snapshot.runs.length, 2)
    assert(snapshot.tasks[0].nextAt! > Date.now())
  } finally {
    await restored.close()
  }
})

void test('weekly selections respect the start boundary and multiple weekdays', () => {
  const schedule = { start: '2030-03-09T13:30', frequency: 'weekly' as const, weekdays: [1, 3] }
  for (const [after, expected] of [
    ['2030-03-04T08:00', '2030-03-11T13:30'],
    ['2030-03-11T13:30', '2030-03-13T13:30'],
    ['2030-03-13T13:31', '2030-03-18T13:30'],
  ])
    assert.equal(nextScheduledOccurrence(schedule, Date.parse(after)), Date.parse(expected))
})

void test('关闭停止领取，重开合并遗漏触发，已领取任务在关闭期间完成落盘', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-scheduled-activation-'))
  const path = join(dir, 'tasks.json')
  const features = new TestFeatureActivation()
  const entered = Promise.withResolvers<AbortSignal>()
  const release = Promise.withResolvers<string>()
  let starts = 0
  let changes = 0
  const service = new ScheduledTaskService({
    path,
    activation: () => features.access.signal('scheduled-tasks'),
    changed: () => {
      changes++
    },
    run: async (_task, _id, signal) => {
      starts++
      entered.resolve(signal)
      return release.promise
    },
    buildWorkflow: async () => assert.fail('已有工作流无需再试跑'),
  })
  const unsubscribe = features.subscribeActivation((_id, enabled) =>
    enabled ? service.start() : service.suspend()
  )
  t.after(async () => {
    release.resolve('完成')
    unsubscribe()
    features.access.close()
    await service.close()
    await rm(dir, { recursive: true, force: true })
  })
  const id = '26650f59-8f9b-4075-886b-2e53a63820ab'
  const persisted = JSON.stringify({
    tasks: [
      {
        ...draft,
        id,
        enabled: true,
        readiness: 'ready',
        after: 0,
        schedule: { start: '2020-01-01T09:00', frequency: 'daily' },
        workflow: {
          version: 1,
          sourceTrialRunId: 'trial',
          generatedAt: 1,
          summary: '准备报告',
          steps: ['生成报告'],
          successCriteria: ['有完整报告'],
          blockedConditions: [],
          outputContract: 'Markdown',
        },
      },
    ],
    runs: [],
  })
  // 损坏的文件在停用冷启时也不会被读取或修复。
  await writeFile(path, '{unfinished')
  await service.start()
  await assert.rejects(service.list(), { code: 'FORBIDDEN' })
  assert.equal(await readFile(path, 'utf8'), '{unfinished')
  await writeFile(path, persisted)
  await features.set('scheduled-tasks', true)
  // 定时器在下一轮事件循环触发，此前连关再开不能遗留第二个领取者。
  await features.set('scheduled-tasks', false)
  await features.set('scheduled-tasks', true)
  const signal = await entered.promise
  const queued = service.command({ action: 'pause', id })
  await Promise.all([
    assert.rejects(queued, { code: 'FORBIDDEN' }),
    features.set('scheduled-tasks', false),
  ])
  assert.equal(signal.aborted, false)
  assert.equal(changes, 1)
  release.resolve('离线完成的报告')
  // 列表此时已经撤下，通过持久化回执检查已领取任务仍然完成。
  let completed = false
  for (let attempt = 0; attempt < 100 && !completed; ++attempt) {
    const { runs } = JSON.parse(await readFile(path, 'utf8'))
    completed = runs[0]?.status === 'completed'
    if (!completed) await setTimeout(5)
  }
  assert.equal(completed, true)
  assert.equal(changes, 1)
  await features.set('scheduled-tasks', true)
  const { tasks, runs } = await service.list()
  assert.equal(tasks[0].enabled, true)
  assert.ok(tasks[0].nextAt! > Date.now())
  assert.deepEqual(
    runs.map((run) => run.text),
    ['离线完成的报告']
  )
  assert.equal(starts, 1)
})

void test('trial, pause, manual run, resume and prompt revisions keep one authoritative workflow', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-scheduled-'))
  const service = new ScheduledTaskService({
    path: join(dir, 'tasks.json'),
    changed() {},
    async run() {
      return 'Reviewed'
    },
    async buildWorkflow(_draft, run) {
      assert.equal(run.text, 'Reviewed')
      return {
        sourceTrialRunId: run.id,
        generatedAt: Date.now(),
        summary: 'Review',
        steps: ['Read'],
        successCriteria: [],
        blockedConditions: [],
        outputContract: 'Report',
      }
    },
  })
  t.after(async () => {
    await service.close()
    await rm(dir, { recursive: true, force: true })
  })
  await assert.rejects(
    service.command({
      action: 'save',
      draft: { ...draft, schedule: { frequency: 'once', start: '2001-01-01T00:00' } },
    }),
    /未来/
  )
  await service.command({ action: 'save', draft })
  const current = async () => (await service.list()).tasks[0]
  const { id } = await current()
  await assert.rejects(service.command({ action: 'enable', id }), /试跑/)
  await assert.rejects(service.command({ action: 'run', id }), /试跑/)
  await service.command({ action: 'trial', id })
  assert.equal((await waitFor('completed', service)).workflowVersion, 1)
  assert.equal((await current()).enabled, false)
  await service.command({ action: 'enable', id })
  assert.equal((await current()).nextAt, Date.parse(draft.schedule.start))
  await service.command({ action: 'pause', id })
  await service.command({ action: 'run', id })
  assert.equal((await waitFor('completed', service)).trigger, 'manual')
  assert.equal((await current()).readiness, 'paused')
  assert.equal((await current()).nextAt, null)
  await service.command({ action: 'enable', id })
  await service.command({ action: 'save', id, draft: { ...draft, name: 'Renamed' } })
  assert.equal((await current()).enabled, true)
  await service.command({ action: 'save', id, draft: { ...draft, prompt: 'A different task' } })
  assert.equal((await current()).workflow, null)
  assert.equal((await service.list()).runs[0].prompt, draft.prompt)
  assert.equal((await current()).enabled, false)
  await service.command({ action: 'trial', id })
  assert.equal((await waitFor('completed', service)).workflowVersion, 2)
  await service.command({ action: 'delete', id })
  assert.deepEqual(await service.list(), { tasks: [], runs: [] })
})

void test('cancelling during workflow synthesis discards a late successful response', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'velaros-scheduled-'))
  const entered = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const service = new ScheduledTaskService({
    path: join(dir, 'tasks.json'),
    changed() {},
    async run() {
      return 'Result'
    },
    async buildWorkflow(_draft, run) {
      entered.resolve()
      await finish.promise
      return {
        sourceTrialRunId: run.id,
        generatedAt: Date.now(),
        summary: 'Check',
        steps: ['Read'],
        successCriteria: [],
        blockedConditions: [],
        outputContract: 'Result',
      }
    },
  })
  t.after(async () => {
    finish.resolve()
    await service.close()
    await rm(dir, { recursive: true, force: true })
  })
  await service.command({ action: 'save', draft })
  const [{ id }] = (await service.list()).tasks
  await service.command({ action: 'trial', id })
  await entered.promise
  await assert.rejects(service.command({ action: 'save', draft, id }), /正在运行/)
  await service.command({ action: 'cancel', id })
  finish.resolve()
  await waitFor('cancelled', service)
  const [task] = (await service.list()).tasks
  assert.equal(task.readiness, 'trial-required')
  assert.equal(task.workflow, null)
})
