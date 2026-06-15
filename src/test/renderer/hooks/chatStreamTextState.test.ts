/**
 * @test-meta
 * title: 聊天流式文本状态
 * summary: 渲染层 · 钩子钩子：聊天流式文本状态的状态流转、副作用与生命周期。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { TextBlock, ThinkingBlock } from '@velaros/core/types'

import { createSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  applyDeltaToSession,
  applyReasoningDeltaToSession,
} from '../../../renderer/src/hooks/chat/state/stream/chatStreamTextState'
import { applyToolCallToSession } from '../../../renderer/src/hooks/chat/state/stream/chatStreamToolState'

function getThinkingBlocks(session: ReturnType<typeof createSession>): ThinkingBlock[] {
  return session.messages
    .flatMap((message) => message.blocks)
    .filter((block): block is ThinkingBlock => block.type === 'thinking')
}

function getTextBlocks(session: ReturnType<typeof createSession>): TextBlock[] {
  return session.messages
    .flatMap((message) => message.blocks)
    .filter((block): block is TextBlock => block.type === 'text')
}

test('visible text deltas continue the current text block across trailing reasoning', () => {
  const session = createSession('session-text-reasoning-text', 1)
  const firstText = applyDeltaToSession(session, '当前目标活')
  const reasoning = applyReasoningDeltaToSession(firstText, {
    id: 'reasoning-1',
    text: '检查当前目标状态。',
  })
  const secondText = applyDeltaToSession(reasoning, '跃，s2 还在进行中。')
  const blocks = secondText.messages.last?.blocks ?? []
  const textBlocks = getTextBlocks(secondText)

  assert.deepEqual(
    blocks.map((block) => block.type),
    ['text', 'thinking']
  )
  assert.equal(textBlocks.length, 1)
  assert.equal(textBlocks[0]?.text, '当前目标活跃，s2 还在进行中。')
})

test('visible text deltas do not merge across tool calls', () => {
  const session = createSession('session-text-tool-text', 1)
  const firstText = applyDeltaToSession(session, '先检查 scratch。')
  const tool = applyToolCallToSession(firstText, {
    toolCallId: 'tool-1',
    toolName: 'run_command',
    args: { cmd: 'ls scratch' },
  })
  const secondText = applyDeltaToSession(tool, 'scratch 目录已创建。')
  const blocks = secondText.messages.last?.blocks ?? []
  const textBlocks = getTextBlocks(secondText)

  assert.deepEqual(
    blocks.map((block) => block.type),
    ['text', 'tool-call', 'text']
  )
  assert.equal(textBlocks.length, 2)
})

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

test('reasoning deltas continue the current thinking block across tool calls before text starts', () => {
  const session = createSession('session-reasoning-tool-interleave', 1)
  const firstThinking = applyReasoningDeltaToSession(session, {
    id: 'reasoning-1',
    text: 'Plan. ',
  })
  const firstTool = applyToolCallToSession(firstThinking, {
    toolCallId: 'tool-1',
    toolName: 'read_file',
    args: { path: 'src/app.ts' },
  })
  const secondThinking = applyReasoningDeltaToSession(firstTool, {
    id: 'reasoning-2',
    text: 'Review result.',
  })
  const secondTool = applyToolCallToSession(secondThinking, {
    toolCallId: 'tool-2',
    toolName: 'run_command',
    args: { cmd: 'bun test' },
  })

  const blocks = secondTool.messages.last?.blocks ?? []
  const thinkingBlocks = getThinkingBlocks(secondTool)
  const toolCallIds = blocks
    .filter((block) => block.type === 'tool-call')
    .map((block) => block.toolCallId)

  assert.deepEqual(
    blocks.map((block) => block.type),
    ['thinking', 'tool-call', 'tool-call']
  )
  assert.equal(thinkingBlocks.length, 1)
  assert.equal(thinkingBlocks[0]?.text, 'Plan. Review result.')
  assert.deepEqual(toolCallIds, ['tool-1', 'tool-2'])
})

test('reasoning deltas after visible text starts preserve transcript order', () => {
  const session = createSession('session-reasoning-after-text', 1)
  const firstThinking = applyReasoningDeltaToSession(session, {
    id: 'reasoning-1',
    text: 'Plan. ',
  })
  const firstTool = applyToolCallToSession(firstThinking, {
    toolCallId: 'tool-1',
    toolName: 'read_file',
    args: { path: 'src/app.ts' },
  })
  const visibleText = applyDeltaToSession(firstTool, 'Partial answer.')
  const secondThinking = applyReasoningDeltaToSession(visibleText, {
    id: 'reasoning-2',
    text: 'Follow-up reasoning.',
  })
  const blocks = secondThinking.messages.last?.blocks ?? []
  const thinkingBlocks = getThinkingBlocks(secondThinking)

  assert.deepEqual(
    blocks.map((block) => block.type),
    ['thinking', 'tool-call', 'text', 'thinking']
  )
  assert.equal(thinkingBlocks.length, 2)
})
