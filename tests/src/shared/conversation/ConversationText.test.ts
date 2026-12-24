import { type ConversationTextProjection } from '@velaros-ai/host-runtime/ConversationContracts'
import { isConversationTextProjection } from '@velaros-ai/host-runtime/ConversationGuards'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const projection: ConversationTextProjection = {
  id: 'conversation:text:run:turn',
  runId: 'run',
  turnId: 'turn',
  phase: 'preview',
  text: 'Current response',
}

void test('text notices accept the current phases and reject values that merely stringify to one', () => {
  for (const phase of ['preview', 'accepted', 'rejected'])
    assert.equal(isConversationTextProjection({ ...projection, phase }), true)
  for (const phase of [['preview'], { toString: null }, null, 1])
    assert.equal(isConversationTextProjection({ ...projection, phase }), false)
})
