import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  type ConversationThinkingProjection,
  isConversationThinkingProjection,
} from '@shared/conversation/ConversationThinking'

const projection: ConversationThinkingProjection = {
  id: 'conversation:thinking:run:turn',
  runId: 'run',
  turnId: 'turn',
  phase: 'update',
  text: 'Current thinking',
}

void test('thinking notices reject non-string phases without coercion or exceptions', () => {
  assert.equal(isConversationThinkingProjection(projection), true)
  assert.equal(isConversationThinkingProjection({ ...projection, phase: 'rejected' }), true)
  for (const phase of [['update'], { toString: null }, null, 1])
    assert.equal(isConversationThinkingProjection({ ...projection, phase }), false)
})
