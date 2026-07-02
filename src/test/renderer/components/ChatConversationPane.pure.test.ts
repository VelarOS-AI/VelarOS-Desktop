/**
 * @test-meta
 * title: 对话面板纯函数
 * summary: 渲染层 · 组件：验证对话面板派生最新消息与记忆召回上下文的顺序规则。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import type { ChatMessage } from '@velaros/core/types'

import type { ChatMessageRunMarker, ChatTurnContextSnapshot } from '../../../renderer/src/hooks/chat'
import {
  buildConversationRecalledMemoryMap,
  findLatestAssistantConversationMessage,
  findLatestConversationRecalledMemories,
} from '../../../renderer/src/utils/chat/chatConversationScroll.utils'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ChatConversationPaneSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/layout/ChatConversationPane.tsx'
)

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

function createRunMarker(messageId: string, turnCount: number): ChatMessageRunMarker {
  return {
    messageId,
    status: 'completed',
    detail: null,
    turnCount,
    turnKind: 'totalTurns',
    timestamp: turnCount,
  }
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

test('conversation pane maps recalled memories to the owning assistant response', () => {
  const firstTurnMemory = [{ id: 'memory-first-turn' }] as ChatTurnContextSnapshot['recalledMemories']
  const latestTurnMemory = [{ id: 'memory-latest-turn' }] as ChatTurnContextSnapshot['recalledMemories']
  const messages = [
    createMessage('user-1', 'user'),
    createMessage('assistant-1', 'assistant'),
    createMessage('user-2', 'user'),
    createMessage('assistant-2', 'assistant'),
  ]
  const messageRunMarkers = [
    createRunMarker('assistant-1', 1),
    createRunMarker('assistant-2', 3),
  ]
  const contexts = [
    createTurnContext({ id: 'turn-1', turn: 1, timestamp: 10, recalledMemories: firstTurnMemory }),
    createTurnContext({ id: 'turn-2-empty', turn: 2, timestamp: 20 }),
    createTurnContext({ id: 'turn-3', turn: 3, timestamp: 30, recalledMemories: latestTurnMemory }),
  ]

  const recalledMemoryMap = buildConversationRecalledMemoryMap({
    messages,
    messageRunMarkers,
    turnContexts: contexts,
  })

  assert.equal(recalledMemoryMap.get('assistant-1'), firstTurnMemory)
  assert.equal(recalledMemoryMap.get('assistant-2'), latestTurnMemory)
  assert.equal(recalledMemoryMap.has('user-1'), false)
})

test('conversation pane treats runtime running as transcript streaming', () => {
  const paneSource = readFileSync(ChatConversationPaneSourcePath, 'utf8')

  // 单一交互状态：流式与运行中统一为 isChatInteractionRunActive（等待交互不算推进）。
  assert.match(
    paneSource,
    /const isRunActive = isChatInteractionRunActive\(interactionState\)/u
  )
  assert.match(paneSource, /const isTranscriptRunActive = isRunActive/u)
  assert.match(paneSource, /const activeAssistantMessageId = isTranscriptRunActive/u)
  assert.match(paneSource, /const fallbackAssistantMessageId = optionalWhenLazy/u)
  assert.match(paneSource, /streamingAssistantMessageId \?\? fallbackAssistantMessageId/u)
  assert.match(
    paneSource,
    /\(message: ChatMessage\) => isTranscriptRunActive && message\.id === activeAssistantMessageId/u
  )
  assert.doesNotMatch(
    paneSource,
    /\(message: ChatMessage\) => isStreaming && message\.id === streamingAssistantMessageId/u
  )
})
