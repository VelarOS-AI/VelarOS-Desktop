import { expect, test } from 'bun:test'

import { KernelBackgroundJobManager } from '@velaros/agent-runtime'
import type { KernelBackgroundJob } from '@velaros/agent-runtime'

test('kernel background job manager notifies terminal listener on completion and failure', () => {
  const terminalJobs: KernelBackgroundJob[] = []
  const manager = new KernelBackgroundJobManager({
    onTerminal: (job: KernelBackgroundJob) => {
      terminalJobs.push(job)
    },
  } as any)

  const completed = manager.start({
    sessionId: 'session-1',
    kind: 'sub-agent',
    label: 'Verifier',
  })
  manager.complete(completed.id, { result: 'all checks passed' })

  const failed = manager.start({
    sessionId: 'session-1',
    kind: 'sub-agent',
    label: 'Builder',
  })
  manager.fail(failed.id, { error: 'build failed' })

  expect(terminalJobs.map((job) => [job.label, job.status, job.result, job.error])).toEqual([
    ['Verifier', 'completed', 'all checks passed', undefined],
    ['Builder', 'failed', undefined, 'build failed'],
  ])
})

test('kernel background terminal listener failure does not change job status', () => {
  const manager = new KernelBackgroundJobManager({
    onTerminal: () => {
      throw new Error('notification failed')
    },
  } as any)
  const job = manager.start({
    sessionId: 'session-1',
    kind: 'sub-agent',
    label: 'Verifier',
  })

  const completed = manager.complete(job.id, { result: 'done' })

  expect(completed.status).toBe('completed')
})
