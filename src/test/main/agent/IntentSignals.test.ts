/**
 * @test-meta
 * title: Agent runtime intent signals
 * summary: 主进程 · 智能体：验证共享意图信号文本抽取逻辑。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { extractLatestUserTextFromMessages } from '@velaros/agent-runtime'

test('extractLatestUserTextFromMessages skips empty latest user turns', () => {
  const messages: ModelMessage[] = [
    { role: 'user', content: '  读代码确认当前实现  ' },
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: [{ type: 'text', text: '   ' }] } as ModelMessage,
  ]

  assert.equal(extractLatestUserTextFromMessages(messages), '读代码确认当前实现')
})

test('extractLatestUserTextFromMessages joins multi-part text content', () => {
  const messages: ModelMessage[] = [
    {
      role: 'user',
      content: [
        { type: 'text', text: '打开 example.com' },
        { type: 'text', text: '然后截图' },
      ],
    } as ModelMessage,
  ]

  assert.equal(extractLatestUserTextFromMessages(messages), '打开 example.com\n然后截图')
})
