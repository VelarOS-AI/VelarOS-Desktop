import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ScheduledTaskRun, ScheduledTaskRunTranscript, ScheduledTasksChangedEvent } from '@velaros/ipc'
import { transcriptToReplayWorkerThread } from '@mods/scheduled-tasks/renderer/models/transcriptReplay'
import { subscribeScheduledTaskRunHistory } from '@mods/scheduled-tasks/renderer/models/runHistorySubscription'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

void test('interrupted replay preserves evidence without asserting an active or completed execution', () => {
  const transcript: ScheduledTaskRunTranscript = {
    version: 1, runId: 'before-crash', taskId: 'first', taskName: 'first', prompt: 'write once',
    status: 'interrupted', startedAt: 2, finishedAt: null, detail: '上次运行的最终状态未确认。',
    blocks: [{ kind: 'tool', toolCallId: 'write', toolName: 'write-file', args: { path: 'a' } }],
  }
  const replay = transcriptToReplayWorkerThread(transcript)
  assert.equal(replay.status, null)
  assert.match(replay.summary ?? '', /最终状态.*未确认/u)
  const tool = replay.messages[1]?.blocks[0]
  assert.equal(tool?.type, 'tool-call')
  if (tool?.type === 'tool-call') {
    assert.equal(tool.isRunning, false)
    assert.deepEqual(tool.args, { path: 'a' })
  }
})

void test('run-history subscriptions consume change events and ignore stale or disposed reads', async () => {
  const reads: Array<ReturnType<typeof deferred<ScheduledTaskRun[]>>> = []
  const delivered: ScheduledTaskRun[][] = []
  const errors: unknown[] = []
  let listener!: (event: ScheduledTasksChangedEvent) => void
  let unsubscribed = false
  const dispose = subscribeScheduledTaskRunHistory('first', {
    listRuns: async () => { const read = deferred<ScheduledTaskRun[]>(); reads.push(read); return read.promise },
    subscribe: (callback) => { listener = callback; return () => { unsubscribed = true } },
    onRuns: (runs) => delivered.push(runs), onError: (error) => errors.push(error),
  })
  const changed = () => listener({ kind: 'velaros.scheduledTasksChanged', taskIds: ['first'], changedAt: 10 })
  const running: ScheduledTaskRun = {
    id: 'run', taskId: 'first', startedAt: 1, finishedAt: null, status: 'running', detail: null,
  }
  const terminal: ScheduledTaskRun = { ...running, finishedAt: 2, status: 'success' }
  try {
    listener({ kind: 'velaros.scheduledTasksChanged', taskIds: ['another'], changedAt: 10 })
    assert.equal(reads.length, 1)
    changed()
    changed()
    assert.equal(reads.length, 3)
    reads[2]!.resolve([terminal])
    await Promise.resolve()
    await Promise.resolve()
    reads[1]!.resolve([running])
    reads[0]!.resolve([])
    await Promise.resolve()
    await Promise.resolve()
    assert.deepEqual(delivered, [[terminal]])
    changed()
    dispose()
    reads[3]!.resolve([])
    await Promise.resolve()
    await Promise.resolve()
    assert.deepEqual(delivered, [[terminal]])
    assert.deepEqual(errors, [])
    assert.equal(unsubscribed, true)
  } finally {
    dispose()
  }
})
