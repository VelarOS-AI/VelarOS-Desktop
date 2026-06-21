/**
 * @test-meta
 * title: Crew run worker thread resolution
 * summary: 渲染层 · Crew Debug：run scope 应精确解析对应 worker thread，避免只停留在 handoff ref。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  resolveCrewRunWorkerThreads,
} from '../../../../renderer/src/features/chat/crew-debug/crewRunWorkerThreads.pure'

test('crew run detail resolves worker threads from envelope-specific crew delegate titles', () => {
  const threads = [
    { threadId: 'thread-1', title: 'Crew delegate env-1' },
    { threadId: 'thread-other', title: 'Unrelated sub-agent' },
    { threadId: 'thread-2', title: 'Crew delegate env-2' },
  ]

  const resolved = resolveCrewRunWorkerThreads(
    {
      envelopeIds: ['env-1', 'env-2'],
      workerThreadIds: [],
    },
    threads
  )

  assert.deepEqual(resolved.map((thread) => thread.threadId), ['thread-1', 'thread-2'])
})

test('crew run detail also resolves worker threads from explicit thread ids', () => {
  const threads = [
    { threadId: 'subagent:known', title: 'Different title' },
    { threadId: 'subagent:other', title: 'Crew delegate env-other' },
  ]

  const resolved = resolveCrewRunWorkerThreads(
    {
      envelopeIds: ['env-1'],
      workerThreadIds: ['subagent:known'],
    },
    threads
  )

  assert.deepEqual(resolved.map((thread) => thread.threadId), ['subagent:known'])
})
