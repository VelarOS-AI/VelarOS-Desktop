/**
 * @test-meta
 * title: 团队意图文本提取
 * summary: 主进程 · Agent：验证从消息历史提取最新用户文本的行为。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { extractLatestUserTextFromMessages } from '@velaros/agent-runtime'

test('extractLatestUserTextFromMessages skips blank latest user turns', () => {
  const messages = [
    { role: 'user', content: '   ' },
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: '请修复这个测试' },
  ] as ModelMessage[]

  assert.equal(extractLatestUserTextFromMessages(messages), '请修复这个测试')
})

test('extractLatestUserTextFromMessages joins multi-part text content', () => {
  const messages = [
    {
      role: 'user',
      content: [
        { type: 'text', text: '打开 example.com' },
        { type: 'text', text: '然后截图' },
      ],
    },
  ] as ModelMessage[]

  assert.equal(extractLatestUserTextFromMessages(messages), '打开 example.com\n然后截图')
})
