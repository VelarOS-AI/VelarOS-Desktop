/**
 * @test-meta
 * title: Kernel Background Jobs
 * summary: 主进程 · 智能体：验证 session-scoped background job registry 和完成摘要 drain。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  InMemoryKernelBackgroundJobOutputStore,
  KernelBackgroundJobManager,
  type KernelBackgroundJobOutputStore,
} from '@velaros/agent-runtime'

test('KernelBackgroundJobManager tracks running jobs per session and drains completion notes once', () => {
  const jobs = new KernelBackgroundJobManager()

  const job = jobs.start({
    sessionId: 'session-a',
    kind: 'task',
    label: 'review core',
  })
  const failedJob = jobs.start({
    sessionId: 'session-a',
    kind: 'bash',
    label: 'long test',
  })
  jobs.start({
    sessionId: 'session-b',
    kind: 'bash',
    label: 'other session',
  })

  assert.equal(jobs.runningForSession('session-a').length, 2)
  assert.equal(jobs.runningForSession('session-b').length, 1)

  jobs.complete(job.id, {
    result: 'sub-agent finished',
  })
  jobs.fail(failedJob.id, {
    error: 'exit 1',
  })

  assert.equal(jobs.runningForSession('session-a').length, 0)
  assert.equal(
    jobs.drainCompletedNote('session-a'),
    `Background job updates since your last message: Background task "review core" [${job.id}] completed: sub-agent finished; Background task "long test" [${failedJob.id}] failed: exit 1. Read, wait for, or cancel still-running tasks if you need more detail.`
  )
  assert.equal(jobs.drainCompletedNote('session-a'), null)
})

test('KernelBackgroundJobManager cancels only the target session jobs', () => {
  const jobs = new KernelBackgroundJobManager()

  const job = jobs.start({ sessionId: 'session-a', kind: 'task', label: 'a' })
  jobs.start({ sessionId: 'session-b', kind: 'task', label: 'b' })

  assert.equal(jobs.cancelSession('session-a'), 1)
  assert.equal(jobs.runningForSession('session-a').length, 0)
  assert.equal(jobs.runningForSession('session-b').length, 1)
  assert.equal(
    jobs.drainCompletedNote('session-a'),
    `Background job updates since your last message: Background task "a" [${job.id}] cancelled. Read, wait for, or cancel still-running tasks if you need more detail.`
  )
})

test('KernelBackgroundJobManager cancels a selected session job and invokes its cancel handler', () => {
  const jobs = new KernelBackgroundJobManager()
  const cancelled: string[] = []
  const job = jobs.start({
    sessionId: 'session-a',
    kind: 'task',
    label: 'a',
    onCancel: (cancelledJob) => {
      cancelled.push(cancelledJob.id)
    },
  })
  const otherSessionJob = jobs.start({ sessionId: 'session-b', kind: 'task', label: 'b' })

  assert.equal(jobs.cancelForSession('session-b', job.id), null)
  assert.equal(jobs.cancelForSession('session-a', otherSessionJob.id), null)

  const result = jobs.cancelForSession('session-a', job.id)

  assert.equal(result?.status, 'cancelled')
  assert.deepEqual(cancelled, [job.id])
  assert.equal(jobs.runningForSession('session-a').length, 0)
  assert.deepEqual(jobs.snapshotOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'task',
    label: 'a',
    status: 'cancelled',
    output: '',
  })
})

test('KernelBackgroundJobManager cascades cancellation through background job lineage', () => {
  const jobs = new KernelBackgroundJobManager()

  jobs.start({
    sessionId: 'parent-session',
    kind: 'task',
    label: 'parent owned job',
  })
  jobs.start({
    sessionId: 'child-session',
    parentSessionId: 'parent-session',
    kind: 'task',
    label: 'child sub-agent',
  })
  jobs.start({
    sessionId: 'grandchild-session',
    parentSessionId: 'child-session',
    kind: 'task',
    label: 'grandchild sub-agent',
  })
  jobs.start({
    sessionId: 'sibling-session',
    parentSessionId: 'other-parent',
    kind: 'task',
    label: 'unrelated sibling',
  })

  assert.equal(jobs.cancelSession('parent-session'), 3)
  assert.equal(jobs.runningForSession('parent-session').length, 0)
  assert.equal(jobs.runningForSession('child-session').length, 0)
  assert.equal(jobs.runningForSession('grandchild-session').length, 0)
  assert.equal(jobs.runningForSession('sibling-session').length, 1)
})

test('KernelBackgroundJobManager queues one stalled warning after no visible output', () => {
  let now = 1_000
  const jobs = new KernelBackgroundJobManager({
    now: () => now,
    stalledAfterMs: 1_000,
  })
  const job = jobs.start({
    sessionId: 'session-a',
    kind: 'bash',
    label: 'dev server',
  })

  now = 1_999
  assert.equal(jobs.recordStalledJobs({ sessionId: 'session-a' }), 0)

  jobs.recordVisibleOutput(job.id)
  now = 2_998
  assert.equal(jobs.recordStalledJobs({ sessionId: 'session-a' }), 0)

  now = 2_999
  assert.equal(jobs.recordStalledJobs({ sessionId: 'session-a' }), 1)
  assert.equal(jobs.recordStalledJobs({ sessionId: 'session-a' }), 0)
  assert.equal(
    jobs.drainCompletedNote('session-a'),
    `Background job updates since your last message: Background task "dev server" [${job.id}] may be stalled: no visible output for 1s. Read, wait for, or cancel still-running tasks if you need more detail.`
  )
})

test('KernelBackgroundJobManager drains output incrementally within the owning session', () => {
  const jobs = new KernelBackgroundJobManager()
  const job = jobs.start({
    sessionId: 'session-a',
    kind: 'bash',
    label: 'dev server',
  })

  jobs.appendOutput(job.id, 'ready\n')
  jobs.appendOutput(job.id, 'listening\n')

  assert.equal(jobs.readOutputForSession('session-b', job.id), null)
  assert.deepEqual(jobs.readOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'dev server',
    status: 'running',
    output: 'ready\nlistening\n',
  })
  assert.deepEqual(jobs.readOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'dev server',
    status: 'running',
    output: '',
  })

  jobs.appendOutput(job.id, 'done\n')
  jobs.complete(job.id, { result: 'exit 0' })

  assert.deepEqual(jobs.snapshotOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'dev server',
    status: 'completed',
    output: 'ready\nlistening\ndone\nexit 0',
  })
  assert.deepEqual(jobs.readOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'dev server',
    status: 'completed',
    output: 'done\nexit 0',
  })
})

test('KernelBackgroundJobManager exposes terminal completion results and failure errors through output readers', () => {
  const jobs = new KernelBackgroundJobManager()
  const completed = jobs.start({
    sessionId: 'session-a',
    kind: 'task',
    label: 'review core',
  })
  const failed = jobs.start({
    sessionId: 'session-a',
    kind: 'bash',
    label: 'long test',
  })

  jobs.complete(completed.id, { result: 'sub-agent finished' })
  jobs.fail(failed.id, { error: 'exit 1' })

  assert.deepEqual(jobs.readOutputForSession('session-a', completed.id), {
    id: completed.id,
    sessionId: 'session-a',
    kind: 'task',
    label: 'review core',
    status: 'completed',
    output: 'sub-agent finished',
  })
  assert.deepEqual(jobs.readOutputForSession('session-a', completed.id), {
    id: completed.id,
    sessionId: 'session-a',
    kind: 'task',
    label: 'review core',
    status: 'completed',
    output: '',
  })
  assert.deepEqual(jobs.snapshotOutputForSession('session-a', completed.id), {
    id: completed.id,
    sessionId: 'session-a',
    kind: 'task',
    label: 'review core',
    status: 'completed',
    output: 'sub-agent finished',
  })
  assert.deepEqual(jobs.readOutputForSession('session-a', failed.id), {
    id: failed.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'long test',
    status: 'failed',
    output: 'exit 1',
  })
})

test('KernelBackgroundJobManager caps cached output tail without corrupting incremental reads', () => {
  const jobs = new KernelBackgroundJobManager({ outputMaxChars: 10 })
  const job = jobs.start({
    sessionId: 'session-a',
    kind: 'bash',
    label: 'verbose process',
  })

  jobs.appendOutput(job.id, 'ABCDEFGHIJKLMNO')

  assert.deepEqual(jobs.snapshotOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'verbose process',
    status: 'running',
    truncated: true,
    omittedChars: 5,
    output: 'FGHIJKLMNO',
  })
  assert.deepEqual(jobs.readOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'verbose process',
    status: 'running',
    truncated: true,
    omittedChars: 5,
    output: 'FGHIJKLMNO',
  })

  jobs.appendOutput(job.id, 'PQRST')

  assert.deepEqual(jobs.snapshotOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'verbose process',
    status: 'running',
    truncated: true,
    omittedChars: 10,
    output: 'KLMNOPQRST',
  })
  assert.deepEqual(jobs.readOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'verbose process',
    status: 'running',
    truncated: true,
    omittedChars: 10,
    output: 'PQRST',
  })

  jobs.appendOutput(job.id, 'UVWXYZ')

  assert.deepEqual(jobs.snapshotOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'verbose process',
    status: 'running',
    truncated: true,
    omittedChars: 16,
    output: 'QRSTUVWXYZ',
  })
  assert.deepEqual(jobs.readOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'verbose process',
    status: 'running',
    truncated: true,
    omittedChars: 16,
    output: 'UVWXYZ',
  })
})

test('KernelBackgroundJobManager reads artifact-backed output beyond the cached tail', () => {
  const outputStore = new InMemoryKernelBackgroundJobOutputStore()
  const jobs = new KernelBackgroundJobManager({
    outputMaxChars: 10,
    outputStore,
  })
  const job = jobs.start({
    sessionId: 'session-a',
    kind: 'bash',
    label: 'verbose process',
  })

  jobs.appendOutput(job.id, 'ABCDEFGHIJKLMNO')

  assert.deepEqual(jobs.readOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'verbose process',
    status: 'running',
    output: 'ABCDEFGHIJKLMNO',
  })

  jobs.appendOutput(job.id, 'PQRST')
  jobs.complete(job.id, { result: 'exit 0' })

  assert.deepEqual(jobs.readOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'verbose process',
    status: 'completed',
    output: 'PQRST\nexit 0',
  })
  assert.deepEqual(jobs.snapshotOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'verbose process',
    status: 'completed',
    output: 'ABCDEFGHIJKLMNOPQRST\nexit 0',
  })
  assert.equal(outputStore.get(job.id)?.output, 'ABCDEFGHIJKLMNOPQRST\nexit 0')
})

test('KernelBackgroundJobManager drops session jobs and artifact output by lineage', () => {
  const outputStore = new InMemoryKernelBackgroundJobOutputStore()
  const jobs = new KernelBackgroundJobManager({
    outputStore,
  })
  const parent = jobs.start({
    sessionId: 'session-a',
    kind: 'task',
    label: 'parent',
  })
  const child = jobs.start({
    sessionId: 'session-child',
    parentSessionId: 'session-a',
    kind: 'task',
    label: 'child',
  })
  const other = jobs.start({
    sessionId: 'session-b',
    kind: 'task',
    label: 'other',
  })
  jobs.appendOutput(parent.id, 'parent output')
  jobs.appendOutput(child.id, 'child output')
  jobs.appendOutput(other.id, 'other output')
  jobs.complete(parent.id, { result: 'done' })
  jobs.complete(child.id, { result: 'done' })
  jobs.complete(other.id, { result: 'done' })

  assert.equal(jobs.dropSession('session-a'), 2)
  assert.equal(jobs.snapshotOutputForSession('session-a', parent.id), null)
  assert.equal(jobs.snapshotOutputForSession('session-child', child.id), null)
  assert.equal(outputStore.get(parent.id), null)
  assert.equal(outputStore.get(child.id), null)
  assert.deepEqual(jobs.snapshotOutputForSession('session-b', other.id), {
    id: other.id,
    sessionId: 'session-b',
    kind: 'task',
    label: 'other',
    status: 'completed',
    output: 'other output\ndone',
  })
})

test('KernelBackgroundJobManager prunes terminal jobs by ttl and max count', () => {
  let now = 1_000
  const outputStore = new InMemoryKernelBackgroundJobOutputStore()
  const jobs = new KernelBackgroundJobManager({
    now: () => now,
    outputStore,
    terminalJobTtlMs: 100,
    terminalJobLimit: 1,
  })
  const first = jobs.start({ sessionId: 'session-a', kind: 'task', label: 'first' })
  jobs.appendOutput(first.id, 'first output')
  jobs.complete(first.id, { result: 'first done' })

  now = 1_050
  const second = jobs.start({ sessionId: 'session-a', kind: 'task', label: 'second' })
  jobs.appendOutput(second.id, 'second output')
  jobs.complete(second.id, { result: 'second done' })

  assert.equal(jobs.snapshotOutputForSession('session-a', first.id), null)
  assert.equal(outputStore.get(first.id), null)
  assert.deepEqual(jobs.snapshotOutputForSession('session-a', second.id), {
    id: second.id,
    sessionId: 'session-a',
    kind: 'task',
    label: 'second',
    status: 'completed',
    output: 'second output\nsecond done',
  })

  now = 1_200
  assert.equal(jobs.pruneTerminalJobs(), 1)
  assert.equal(jobs.snapshotOutputForSession('session-a', second.id), null)
  assert.equal(outputStore.get(second.id), null)
})

test('KernelBackgroundJobManager waits for selected jobs in session scope', async () => {
  const jobs = new KernelBackgroundJobManager()
  const running = jobs.start({ sessionId: 'session-a', kind: 'task', label: 'scan auth' })
  const other = jobs.start({ sessionId: 'session-b', kind: 'task', label: 'other session' })

  jobs.appendOutput(running.id, 'started')
  jobs.appendOutput(other.id, 'ignored')

  const waiting = jobs.waitForSession('session-a', {
    jobIds: [running.id, other.id, 'missing-job'],
    timeoutMs: 1_000,
  })

  await new Promise((resolve) => setTimeout(resolve, 5))
  jobs.complete(running.id, { result: 'done' })

  assert.deepEqual(await waiting, [
    {
      id: running.id,
      sessionId: 'session-a',
      kind: 'task',
      label: 'scan auth',
      status: 'completed',
      output: 'started\ndone',
    },
  ])
})

test('KernelBackgroundJobManager wait times out with current running output', async () => {
  const jobs = new KernelBackgroundJobManager()
  const running = jobs.start({ sessionId: 'session-a', kind: 'task', label: 'long scan' })
  jobs.appendOutput(running.id, 'halfway')

  const result = await jobs.waitForSession('session-a', {
    jobIds: [running.id],
    timeoutMs: 1,
  })

  assert.deepEqual(result, [
    {
      id: running.id,
      sessionId: 'session-a',
      kind: 'task',
      label: 'long scan',
      status: 'running',
      output: 'halfway',
    },
  ])
})

test('KernelBackgroundJobManager keeps successful jobs readable when artifact storage fails', () => {
  class FailingOutputStore implements KernelBackgroundJobOutputStore {
    public append(): void {
      throw new Error('disk full')
    }

    public read(): null {
      return null
    }

    public readAll(): null {
      return null
    }

    public dropJob(): void {
      return undefined
    }

    public dropSession(): void {
      return undefined
    }
  }

  const jobs = new KernelBackgroundJobManager({
    outputMaxChars: 10,
    outputStore: new FailingOutputStore(),
  })
  const job = jobs.start({
    sessionId: 'session-a',
    kind: 'bash',
    label: 'verbose process',
  })

  jobs.appendOutput(job.id, 'ABCDEFGHIJKLMNO')
  jobs.complete(job.id, { result: 'exit 0' })

  assert.deepEqual(jobs.snapshotOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'verbose process',
    status: 'completed',
    truncated: true,
    omittedChars: 12,
    artifactError: 'disk full',
    output: 'MNO\nexit 0\njob artifact incomplete: disk full',
  })
})
