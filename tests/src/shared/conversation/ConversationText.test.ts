import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  type ConversationTextProjection,
  isConversationTextProjection,
} from '@shared/conversation/ConversationText'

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
