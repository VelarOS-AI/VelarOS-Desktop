/**
 * @test-meta
 * title: 聊天会话视图模型
 * summary: 渲染层 · 钩子钩子：聊天会话视图模型的纯状态派生与回归场景。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { hasActiveStreamingThinkingBlock } from '../../../renderer/src/hooks/chat/conversation/useChatConversationViewModel'
import type { ChatMessage } from '../../../shared/types'

function assistantMessage(blocks: ChatMessage['blocks']): ChatMessage {
  return {
    id: 'assistant-1',
    role: 'assistant',
    blocks,
    timestamp: 1,
  }
}

test('active streaming thinking only suppresses the generic status row while thinking is the tail block', () => {
  assert.equal(
    hasActiveStreamingThinkingBlock(
      assistantMessage([
        { type: 'thinking', text: 'Inspecting.' },
        {
          type: 'tool-call',
          toolCallId: 'tool-1',
          toolName: 'read_file',
          args: {},
          isRunning: true,
        },
      ])
    ),
    false
  )

  assert.equal(
    hasActiveStreamingThinkingBlock(
      assistantMessage([{ type: 'thinking', text: 'Inspecting.' }])
    ),
    true
  )
})
