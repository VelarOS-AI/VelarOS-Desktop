/**
 * @test-meta
 * title: Velar Hooks runtime
 * summary: 主进程 · Hooks：验证事件流只做旁路记录、支持 cursor 查询和 retention 裁剪。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { VelarHookRuntime } from '../../../main/hooks/VelarHookRuntime'

test('VelarHookRuntime records monotonic events and trims by retention limit', () => {
  let now = 1_000
  const runtime = new VelarHookRuntime({
    retentionLimit: 3,
    now: () => now,
  })

  for (let index = 0; index < 4; index += 1) {
    now += 10
    runtime.recordEvent({
      kind: 'execution.state',
      source: 'test',
      sessionId: 'session-a',
      payload: { index },
    })
  }

  const snapshot = runtime.listEvents()

  assert.equal(snapshot.nextSequence, 5)
  assert.equal(snapshot.droppedBeforeSequence, 2)
  assert.deepEqual(
    snapshot.events.map((event) => event.sequence),
    [2, 3, 4]
  )
  assert.equal(snapshot.events[0]?.timestamp, 1_020)
})

test('VelarHookRuntime filters by cursor, session, workspace context, and kind', () => {
  const runtime = new VelarHookRuntime({ retentionLimit: 10, now: () => 10 })

  runtime.recordEvent({
    kind: 'chat.send.accepted',
    source: 'test',
    sessionId: 'session-a',
    workspaceContextId: 'workspace-a',
    payload: { value: 1 },
  })
  runtime.recordEvent({
    kind: 'execution.agent',
    source: 'test',
    sessionId: 'session-a',
    workspaceContextId: 'workspace-a',
    payload: { value: 2 },
  })
  runtime.recordEvent({
    kind: 'execution.agent',
    source: 'test',
    sessionId: 'session-b',
    workspaceContextId: 'workspace-b',
    payload: { value: 3 },
  })

  const snapshot = runtime.listEvents({
    afterSequence: 1,
    sessionId: 'session-a',
    workspaceContextId: 'workspace-a',
    kinds: ['execution.agent'],
    limit: 10,
  })

  assert.deepEqual(
    snapshot.events.map((event) => event.payload),
    [{ value: 2 }]
  )
  assert.equal(snapshot.nextSequence, 4)
})
