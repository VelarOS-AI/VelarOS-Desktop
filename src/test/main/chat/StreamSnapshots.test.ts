/**
 * @test-meta
 * title: 聊天流快照终态
 * summary: 主进程 · 聊天：终态 state 事件必须关闭快照流，避免恢复时把已结束 UI 拉回运行中。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ChatStreamSnapshotStore } from '../../../main/chat/StreamSnapshots'

test('stream snapshots treat terminal state events as completed streams', () => {
  const store = new ChatStreamSnapshotStore()
  const sessionId = 'session-terminal-state'

  store.start(sessionId)
  store.recordEvent(sessionId, {
    type: 'state',
    payload: {
      kind: 'error',
      message: 'context_length_exceeded',
      code: 'context_length_exceeded',
    },
  })

  const consumed = store.getSnapshots([{ sessionId, afterSequence: 1 }])

  assert.deepEqual(consumed, [])
})

test('stream snapshots isolate workspace contexts under the same source session', () => {
  const store = new ChatStreamSnapshotStore()
  const sessionId = 'session-context-stream'

  store.start(sessionId, 'ctx-a')
  store.recordDelta(sessionId, 'a1', 'ctx-a')

  store.start(sessionId, 'ctx-b')
  store.recordDelta(sessionId, 'b1', 'ctx-b')
  store.start(sessionId, 'ctx-b')
  store.recordDelta(sessionId, 'b2', 'ctx-b')

  const [contextA] = store.getSnapshots([{ sessionId, workspaceContextId: 'ctx-a' }])
  const [contextB] = store.getSnapshots([{ sessionId, workspaceContextId: 'ctx-b' }])

  assert.equal(contextA?.sourceSessionId, sessionId)
  assert.equal(contextA?.sourceWorkspaceContextId, 'ctx-a')
  assert.deepEqual(contextA?.items, [{ kind: 'delta', sequence: 1, text: 'a1' }])

  assert.equal(contextB?.sourceSessionId, sessionId)
  assert.equal(contextB?.sourceWorkspaceContextId, 'ctx-b')
  assert.deepEqual(contextB?.items, [{ kind: 'delta', sequence: 2, text: 'b2' }])
})
