import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  appendDebugIpcEntry,
  getDebugIpcEntries,
  getDebugTraceStoreRevision,
  subscribeDebugTraceStore,
} from '../../../../../src/renderer/src/hooks/debug/debugIpcTraceStore'

void test('IPC diagnostics retain a bounded window across sessions and notify once per entry', () => {
  const revision = getDebugTraceStoreRevision()
  let notifications = 0
  const unsubscribe = subscribeDebugTraceStore(() => {
    notifications += 1
  })
  for (let index = 0; index < 240; index += 1) {
    appendDebugIpcEntry({
      id: String(index),
      channel: 'test',
      sessionId: index % 2 ? ' first ' : 'second',
      startedAt: index,
      finishedAt: index,
      durationMs: 0,
      ok: true,
    })
  }
  assert.equal(notifications, 240)
  assert.equal(getDebugTraceStoreRevision(), revision + 240)
  assert.equal(getDebugIpcEntries().length, 200)
  assert.equal(getDebugIpcEntries()[0].id, '40')
  assert.equal(getDebugIpcEntries(' first ').length, 100)
  assert.deepEqual(getDebugIpcEntries('unknown'), [])
  const snapshot = getDebugIpcEntries()
  snapshot.length = 0
  assert.equal(getDebugIpcEntries().length, 200)
  unsubscribe()
  appendDebugIpcEntry({
    id: 'last',
    channel: 'test',
    sessionId: 'first',
    startedAt: 0,
    finishedAt: 0,
    durationMs: 0,
    ok: true,
  })
  assert.equal(notifications, 240)
})
