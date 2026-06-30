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
