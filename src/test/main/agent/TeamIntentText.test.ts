/**
 * @test-meta
 * title: Team 意图文本提取
 * summary: 主进程 · 智能体：验证团队调度使用的用户意图文本提取行为。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { IntentTextExtractor } from '@velaros/agent-runtime'

test('IntentTextExtractor skips blank latest user turns', () => {
  const messages: ModelMessage[] = [
    { role: 'user', content: '请修复这个测试' },
    { role: 'assistant', content: '我看看。' },
    { role: 'user', content: '   ' },
  ]

  assert.equal(new IntentTextExtractor().extractLatestUserText(messages), '请修复这个测试')
})

test('IntentTextExtractor joins multi-part text content', () => {
  const messages: ModelMessage[] = [
    {
      role: 'user',
      content: [
        { type: 'text', text: '打开 example.com' },
        { type: 'text', text: '然后截图' },
      ],
    } as ModelMessage,
  ]

  assert.equal(new IntentTextExtractor().extractLatestUserText(messages), '打开 example.com\n然后截图')
})
