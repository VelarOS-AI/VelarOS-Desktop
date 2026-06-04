/**
 * @test-meta
 * title: chat execution DVD replay state
 * summary: renderer · replays DVD entries into isolated session state.
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  applyNextExecutionDvdReplayEntry,
  createExecutionDvdReplayState,
} from '../../../renderer/src/hooks/chat/replay/chatExecutionDvdReplayState'
import type { ChatExecutionDvdRecording } from '../../../shared/chat-stream'

const recording: ChatExecutionDvdRecording = {
  schemaVersion: 1,
  id: 'dvd-1',
  sourceSessionId: 'session-1',
  triggerMessageId: 'message-1',
  createdAt: 1,
  startedAt: 1,
  finishedAt: 5,
  metadata: {},
  triggerMessage: {
    role: 'user',
    messageId: 'message-1',
    textBlocks: ['Run the task'],
    toolCalls: [],
  },
  entries: [
    { kind: 'delta', sequence: 1, timestamp: 2, text: 'Hel' },
    { kind: 'delta', sequence: 2, timestamp: 3, text: 'lo' },
    {
      kind: 'interaction',
      sequence: 3,
      timestamp: 4,
      interaction: {
        kind: 'confirmation',
        executionId: 'exec-1',
        approved: true,
        rejectionMessage: null,
        userActionCardResults: [],
      },
    },
    { kind: 'event', sequence: 4, timestamp: 5, event: { type: 'end' } },
  ],
}

test('dvd replay starts from an isolated session containing the trigger user message', () => {
  const state = createExecutionDvdReplayState(recording)

  assert.equal(state.status, 'idle')
  assert.equal(state.cursor, 0)
  assert.equal(state.session.id, 'dvd-replay:dvd-1')
  assert.equal(state.session.messages.length, 1)
  assert.equal(state.session.messages[0]?.role, 'user')
  assert.equal(state.session.messages[0]?.blocks[0]?.type, 'text')
  assert.equal(
    state.session.messages[0]?.blocks[0]?.type === 'text'
      ? state.session.messages[0].blocks[0].text
      : '',
    'Run the task'
  )
})

test('dvd replay applies deltas and records interactions without executing them', () => {
  let state = createExecutionDvdReplayState(recording)
  state = applyNextExecutionDvdReplayEntry(state)
  state = applyNextExecutionDvdReplayEntry(state)
  state = applyNextExecutionDvdReplayEntry(state)

  const assistant = state.session.messages[1]
  assert.equal(assistant?.role, 'assistant')
  assert.equal(assistant?.blocks[0]?.type, 'text')
  assert.equal(assistant?.blocks[0]?.type === 'text' ? assistant.blocks[0].text : '', 'Hello')
  assert.equal(state.recordedInteractions.length, 1)
  assert.equal(state.recordedInteractions[0]?.interaction.kind, 'confirmation')
  assert.equal(state.session.runtime.status, 'running')
})

test('dvd replay marks complete after the final entry', () => {
  let state = createExecutionDvdReplayState(recording)
  while (state.cursor < recording.entries.length) {
    state = applyNextExecutionDvdReplayEntry(state)
  }

  assert.equal(state.status, 'completed')
  assert.equal(state.cursor, recording.entries.length)
})
