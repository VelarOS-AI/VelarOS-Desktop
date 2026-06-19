/**
 * @test-meta
 * title: 聊天流后台待处理回放
 * summary: 渲染层 · 钩子：后台 session 的 pending stream 条目已通过 sequence gate，切回时应直接回放。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ChatStreamConsumer } from '@velaros/core/chat-stream'
import type { ChatStreamLogEntry } from '@velaros/core/chat-stream'

import { replayAcceptedPendingLogEntries } from '../../../renderer/src/hooks/chat/runtime/models/chatStreamingPendingReplay'

test('pending stream replay does not recheck entries already accepted by the consumer cursor', () => {
  const sessionId = 'session-background'
  const consumer = new ChatStreamConsumer(sessionId, { initialPhase: 'streaming' })
  const replayedEntries: ChatStreamLogEntry[] = []
  const flushed: Array<[string, boolean | undefined]> = []
  const finalized: string[] = []

  assert.equal(consumer.acceptAppliedSequence(1), true)
  consumer.enqueuePendingDelta(1, 'background text')
  assert.equal(consumer.latestAppliedSequence, 1)

  replayAcceptedPendingLogEntries({
    consumer,
    finalizePendingStop: (targetSessionId) => {
      finalized.push(targetSessionId)
    },
    flushPendingTextDelta: (targetSessionId, immediate) => {
      flushed.push([targetSessionId, immediate])
    },
    replayLogEntry: (targetSessionId, entry) => {
      assert.equal(targetSessionId, sessionId)
      replayedEntries.push(entry)
    },
    sessionId,
  })

  assert.deepEqual(replayedEntries, [
    { kind: 'delta', sequence: 1, text: 'background text' },
  ])
  assert.deepEqual(flushed, [[sessionId, true]])
  assert.deepEqual(finalized, [sessionId])
  assert.equal(consumer.drainPending().length, 0)
  assert.equal(consumer.latestAppliedSequence, 1)
})
