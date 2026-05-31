/**
 * @test-meta
 * title: 聊天流式文本状态
 * summary: 渲染层 · 钩子钩子：聊天流式文本状态的状态流转、副作用与生命周期。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { createSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import { applyReasoningDeltaToSession } from '../../../renderer/src/hooks/chat/state/stream/chatStreamTextState'
import type { ThinkingBlock } from '../../../shared/types'

function getThinkingBlocks(session: ReturnType<typeof createSession>): ThinkingBlock[] {
  return session.messages
    .flatMap((message) => message.blocks)
    .filter((block): block is ThinkingBlock => block.type === 'thinking')
}

test('reasoning deltas ignore repeated cumulative prefixes', () => {
  const session = createSession('session-reasoning-cumulative', 1)
  const firstSession = applyReasoningDeltaToSession(session, {
    id: 'reasoning-1',
    text: 'Now',
  })
  const secondSession = applyReasoningDeltaToSession(firstSession, {
    id: 'reasoning-1',
    text: 'Now I have all',
  })
  const thirdSession = applyReasoningDeltaToSession(secondSession, {
    id: 'reasoning-1',
    text: 'I have all the data',
  })
  const fourthSession = applyReasoningDeltaToSession(thirdSession, {
    id: 'reasoning-1',
    text: 'the data needed',
  })

  const thinkingBlocks = getThinkingBlocks(fourthSession)

  assert.equal(thinkingBlocks.length, 1)
  assert.equal(thinkingBlocks[0]?.text, 'Now I have all the data needed')
})

test('reasoning deltas ignore exact repeated chunks', () => {
  const session = createSession('session-reasoning-duplicate', 1)
  const firstSession = applyReasoningDeltaToSession(session, {
    id: 'reasoning-1',
    text: 'I am thinking.',
  })
  const secondSession = applyReasoningDeltaToSession(firstSession, {
    id: 'reasoning-1',
    text: 'I am thinking.',
  })

  const thinkingBlocks = getThinkingBlocks(secondSession)

  assert.equal(thinkingBlocks.length, 1)
  assert.equal(thinkingBlocks[0]?.text, 'I am thinking.')
})

test('reasoning deltas ignore exact repeated chunks across stream ids', () => {
  const session = createSession('session-reasoning-cross-id-duplicate', 1)
  const firstSession = applyReasoningDeltaToSession(session, {
    id: 'reasoning-1',
    text: 'Let',
  })
  const secondSession = applyReasoningDeltaToSession(firstSession, {
    id: 'raw-reasoning',
    text: 'Let',
  })

  const thinkingBlocks = getThinkingBlocks(secondSession)

  assert.equal(thinkingBlocks.length, 1)
  assert.equal(thinkingBlocks[0]?.text, 'Let')
})

test('adjacent reasoning deltas with different stream ids merge into one thinking block', () => {
  const session = createSession('session-reasoning-stream-ids', 1)
  const firstSession = applyReasoningDeltaToSession(session, {
    id: 'reasoning-1',
    text: 'First stream.',
  })
  const secondSession = applyReasoningDeltaToSession(firstSession, {
    id: 'reasoning-2',
    text: 'Second stream.',
  })

  const thinkingBlocks = getThinkingBlocks(secondSession)

  assert.equal(thinkingBlocks.length, 1)
  assert.equal(thinkingBlocks[0]?.text, 'First stream.Second stream.')
  assert.equal(thinkingBlocks[0]?.streamId, 'reasoning-1')
})
