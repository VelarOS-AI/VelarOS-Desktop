/**
 * @test-meta
 * title: 聊天上下文压缩边界
 * summary: 渲染层 · hooks：基于显式 runId/turnId 计算最后一轮之前的可压缩消息范围。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage } from '@velaros/core/types'

import { resolveLatestRunCompactionBoundary } from '../../../renderer/src/hooks/chat/runtime/hooks/useChat/pure'
import { makeTextBlock } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'

function message(
  id: string,
  role: ChatMessage['role'],
  runId: string,
  timestamp: number
): ChatMessage {
  return {
    id,
    role,
    runId,
    turnId: runId,
    blocks: [makeTextBlock(`${role}:${id}`)],
    timestamp,
  }
}

test('resolveLatestRunCompactionBoundary folds only messages before the latest explicit run', () => {
  const messages = [
    message('u1', 'user', 'run-1', 1),
    message('a1', 'assistant', 'run-1', 2),
    message('u2', 'user', 'run-2', 3),
    message('a2', 'assistant', 'run-2', 4),
  ]

  const boundary = resolveLatestRunCompactionBoundary(messages)

  assert.ok(boundary)
  assert.equal(boundary.latestRunId, 'run-2')
  assert.equal(boundary.latestTurnId, 'run-2')
  assert.equal(boundary.sourceMessageCount, 2)
  assert.equal(boundary.sourceLastMessageId, 'a1')
  assert.equal(boundary.sourceLastMessageTimestamp, 2)
  assert.deepEqual(
    boundary.sourceMessages.map((entry) => entry.id),
    ['u1', 'a1']
  )
})

test('resolveLatestRunCompactionBoundary rejects sessions without explicit latest run metadata', () => {
  const messages: ChatMessage[] = [
    message('u1', 'user', 'run-1', 1),
    message('a1', 'assistant', 'run-1', 2),
    {
      id: 'u2',
      role: 'user',
      blocks: [makeTextBlock('legacy user')],
      timestamp: 3,
    },
  ]

  assert.equal(resolveLatestRunCompactionBoundary(messages), null)
})

test('resolveLatestRunCompactionBoundary returns null when there is nothing above the latest run', () => {
  const messages = [
    message('u1', 'user', 'run-1', 1),
    message('a1', 'assistant', 'run-1', 2),
  ]

  assert.equal(resolveLatestRunCompactionBoundary(messages), null)
})
