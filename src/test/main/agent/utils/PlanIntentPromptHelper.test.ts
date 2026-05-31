/**
 * @test-meta
 * title: 计划意图提示词辅助逻辑
 * summary: 主进程 · 智能体：验证计划意图提示词辅助逻辑的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { detectPlanRequestFromMessages } from '@velaros/agent-runtime'

test('detectPlanRequestFromMessages detects Chinese plan intent', () => {
  assert.equal(
    detectPlanRequestFromMessages([
      {
        role: 'user',
        content: '先做一个计划，然后再改实现。',
      },
    ]),
    true
  )
})

test('detectPlanRequestFromMessages detects English plan intent', () => {
  assert.equal(
    detectPlanRequestFromMessages([
      {
        role: 'user',
        content: 'Please use plan mode before editing.',
      },
    ]),
    true
  )
})

test('detectPlanRequestFromMessages ignores unrelated requests', () => {
  assert.equal(
    detectPlanRequestFromMessages([
      {
        role: 'user',
        content: '直接修一下这个按钮的样式。',
      },
    ]),
    false
  )
})

test('detectPlanRequestFromMessages respects plan negation', () => {
  assert.equal(
    detectPlanRequestFromMessages([
      {
        role: 'user',
        content: '不需要计划，直接改。',
      },
    ]),
    false
  )
  assert.equal(
    detectPlanRequestFromMessages([
      {
        role: 'user',
        content: 'No plan, just fix it.',
      },
    ]),
    false
  )
})

test('detectPlanRequestFromMessages skips generated follow-up user messages', () => {
  const messages: ModelMessage[] = [
    {
      role: 'user',
      content: '请制定计划再执行。',
    },
    {
      role: 'assistant',
      content: '好的。',
    },
    {
      role: 'user',
      content: '当前任务中你已经修改了工作区文件，但还没有运行验证。',
    },
  ]

  assert.equal(detectPlanRequestFromMessages(messages), true)
})

test('detectPlanRequestFromMessages only uses the latest real user request', () => {
  const messages: ModelMessage[] = [
    {
      role: 'user',
      content: '请制定计划。',
    },
    {
      role: 'assistant',
      content: '好的。',
    },
    {
      role: 'user',
      content: '现在直接修这个小问题。',
    },
  ]

  assert.equal(detectPlanRequestFromMessages(messages), false)
})
