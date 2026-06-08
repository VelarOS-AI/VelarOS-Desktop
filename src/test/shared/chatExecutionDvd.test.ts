/**
 * @test-meta
 * title: chat execution DVD model
 * summary: shared · records canonical stream and interaction entries for replay.
 * area: shared
 */
import '../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ChatExecutionDvdRecorder, isChatExecutionDvdRecording } from '@velaros/core/chat-stream'

test('dvd recorder appends delta event and interaction entries in sequence order', () => {
  const recorder = new ChatExecutionDvdRecorder({
    sourceSessionId: 'session-1',
    triggerMessageId: 'message-1',
    triggerMessage: {
      role: 'user',
      messageId: 'message-1',
      textBlocks: ['please run'],
      toolCalls: [],
    },
    metadata: {
      provider: 'openai',
      model: 'gpt-test',
      developerContext: 'dev-workbench',
    },
  })

  recorder.appendDelta('hello')
  recorder.appendEvent({ type: 'state', payload: { kind: 'turn-start', turn: 1 } })
  recorder.appendInteraction({
    kind: 'confirmation',
    executionId: 'exec-1',
    approved: true,
    rejectionMessage: null,
    userActionCardResults: [
      {
        cardId: 'card-1',
        actionKind: 'acknowledge',
        approved: true,
      },
    ],
  })

  const recording = recorder.finalize()

  assert.equal(recording.schemaVersion, 1)
  assert.equal(recording.sourceSessionId, 'session-1')
  assert.equal(recording.triggerMessageId, 'message-1')
  assert.equal(recording.triggerMessage?.textBlocks[0], 'please run')
  assert.deepEqual(
    recording.entries.map((entry) => [entry.kind, entry.sequence]),
    [
      ['delta', 1],
      ['event', 2],
      ['interaction', 3],
    ]
  )
  assert.equal(recording.entries[0]?.timestamp <= recording.entries[1]!.timestamp, true)
})

test('dvd recording validator rejects malformed or future schema payloads', () => {
  const recorder = new ChatExecutionDvdRecorder({
    sourceSessionId: 'session-1',
    triggerMessageId: 'message-1',
  })
  const recording = recorder.finalize()

  assert.equal(isChatExecutionDvdRecording(recording), true)
  assert.equal(isChatExecutionDvdRecording({ ...recording, schemaVersion: 999 }), false)
  assert.equal(isChatExecutionDvdRecording({ ...recording, entries: [{ kind: 'delta' }] }), false)
})
