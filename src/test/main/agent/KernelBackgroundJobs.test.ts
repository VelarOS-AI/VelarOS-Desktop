/**
 * @test-meta
 * title: Kernel Background Jobs
 * summary: 主进程 · 智能体：验证 session-scoped background job registry 和完成摘要 drain。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { KernelBackgroundJobManager } from '@velaros/agent-runtime'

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
    `Background job updates since your last message: Background task "review core" [${job.id}] completed: sub-agent finished; Background task "long test" [${failedJob.id}] failed: exit 1. Read their output or cancel still-running tasks if you need more detail.`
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
    `Background job updates since your last message: Background task "a" [${job.id}] cancelled. Read their output or cancel still-running tasks if you need more detail.`
  )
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
    `Background job updates since your last message: Background task "dev server" [${job.id}] may be stalled: no visible output for 1s. Read their output or cancel still-running tasks if you need more detail.`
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
    output: 'ready\nlistening\ndone\n',
  })
  assert.deepEqual(jobs.readOutputForSession('session-a', job.id), {
    id: job.id,
    sessionId: 'session-a',
    kind: 'bash',
    label: 'dev server',
    status: 'completed',
    output: 'done\n',
  })
})
