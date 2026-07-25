import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ChatMessage } from '@velaros-ai/core/types'

import { getVisibleMessageBlocks } from '../../../../../../apps/desktop/src/renderer/src/components/chat/conversation/models/messageBubbleRenderModel'
import { normalizeChatComposerThinkingPreference } from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/composer/chatComposerThinkingPreference.pure'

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
  void test('migrates legacy off to hidden display without disabling reasoning', () => {
    assert.deepEqual(normalizeChatComposerThinkingPreference({ thinkingDepth: 'off' }), {
      thinkingDepth: 'medium',
      showThinkingProcess: false,
    })
  })

  void test('keeps display visibility independent from the selected reasoning depth', () => {
    assert.deepEqual(
      normalizeChatComposerThinkingPreference({
        thinkingDepth: 'ultra',
        showThinkingProcess: false,
      }),
      { thinkingDepth: 'ultra', showThinkingProcess: false }
    )
  })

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
