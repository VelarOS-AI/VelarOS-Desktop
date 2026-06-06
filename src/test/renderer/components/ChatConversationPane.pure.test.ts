/**
 * @test-meta
 * title: 对话面板纯函数
 * summary: 渲染层 · 组件：验证对话面板派生最新消息与记忆召回上下文的顺序规则。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  findLatestAssistantConversationMessage,
  findLatestConversationRecalledMemories,
} from '../../../renderer/src/components/chat/conversation/layout/ChatConversationPane.pure'
import type { ChatTurnContextSnapshot } from '../../../renderer/src/hooks/chat'
import type { ChatMessage } from '../../../shared/types'

function createMessage(id: string, role: ChatMessage['role']): ChatMessage {
  return {
    id,
    role,
    blocks: [],
    timestamp: 1,
  }
}

function createTurnContext(input: {
  id: string
  turn: number
  timestamp: number
  recalledMemories?: ChatTurnContextSnapshot['recalledMemories']
}): ChatTurnContextSnapshot {
  return {
    id: input.id,
    turn: input.turn,
    timestamp: input.timestamp,
    recalledMemories: input.recalledMemories ?? [],
  } as ChatTurnContextSnapshot
}

test('conversation pane finds latest assistant message without mutating message order', () => {
  const messages = [
    createMessage('user-1', 'user'),
    createMessage('assistant-1', 'assistant'),
    createMessage('user-2', 'user'),
    createMessage('assistant-2', 'assistant'),
  ]

  const latest = findLatestAssistantConversationMessage(messages)

  assert.equal(latest?.id, 'assistant-2')
  assert.deepEqual(messages.map((message) => message.id), [
    'user-1',
    'assistant-1',
    'user-2',
    'assistant-2',
  ])
})

test('conversation pane finds recalled memories from latest turn then timestamp without sorting input', () => {
  const latestTurnMemory = [{ id: 'memory-latest-turn' }] as ChatTurnContextSnapshot['recalledMemories']
  const sameTurnOlderMemory = [{ id: 'memory-same-turn-older' }] as ChatTurnContextSnapshot['recalledMemories']
  const contexts = [
    createTurnContext({ id: 'same-turn-older', turn: 2, timestamp: 30, recalledMemories: sameTurnOlderMemory }),
    createTurnContext({ id: 'older-turn-newer-time', turn: 1, timestamp: 100, recalledMemories: [{ id: 'memory-old-turn' }] as ChatTurnContextSnapshot['recalledMemories'] }),
    createTurnContext({ id: 'latest-turn-empty', turn: 3, timestamp: 80 }),
    createTurnContext({ id: 'latest-turn-memory', turn: 3, timestamp: 70, recalledMemories: latestTurnMemory }),
  ]

  const recalledMemories = findLatestConversationRecalledMemories(contexts)

  assert.equal(recalledMemories, latestTurnMemory)
  assert.deepEqual(contexts.map((context) => context.id), [
    'same-turn-older',
    'older-turn-newer-time',
    'latest-turn-empty',
    'latest-turn-memory',
  ])
})
