import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { getVisibleMessageBlocks } from '@velaros-ai/ui/conversation'
import type { ChatMessage } from '@velaros-ai/ui/conversation/contracts'

const message: ChatMessage = {
  id: 'assistant-with-thinking',
  role: 'assistant',
  timestamp: 1,
  blocks: [
    { type: 'thinking', text: 'private reasoning' },
    { type: 'text', text: 'final answer' },
  ],
}

void describe('chat thinking visibility', () => {
  void test('hides thinking blocks without removing them from the stored message', () => {
    const visibleBlocks = getVisibleMessageBlocks(message, true, {
      showThinkingProcess: false,
    })

    assert.deepEqual(visibleBlocks, [{ type: 'text', text: 'final answer' }])
    assert.equal(message.blocks[0]?.type, 'thinking')
  })

  void test('shows the same stored thinking blocks again when enabled', () => {
    const visibleBlocks = getVisibleMessageBlocks(message, true, {
      showThinkingProcess: true,
    })

    assert.deepEqual(visibleBlocks, message.blocks)
  })
})
