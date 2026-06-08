/**
 * @test-meta
 * title: 编码上下文采集策略
 * summary: 主进程 · 智能体：验证编码上下文采集策略的纯规划行为。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  collectRecentCodingContextUserText,
  resolveCodingContextCollectionPolicy,
} from '@velaros/agent-runtime'

test('collectRecentCodingContextUserText reads the latest three user turns', () => {
  const messages: ModelMessage[] = [
    { role: 'user', content: '第一条' },
    { role: 'assistant', content: '忽略我' },
    { role: 'user', content: '第二条' },
    {
      role: 'user',
      content: [
        { type: 'text', text: '第三条' },
        { type: 'text', text: '继续' },
      ],
    } as ModelMessage,
    { role: 'user', content: '第四条' },
  ]

  assert.equal(
    collectRecentCodingContextUserText(messages),
    ['第二条', '第三条\n继续', '第四条'].join('\n')
  )
})

test('resolveCodingContextCollectionPolicy disables recall for internal lightweight tasks', () => {
  const policy = resolveCodingContextCollectionPolicy({
    messages: [{ role: 'user', content: '发个任务试试看，只读探针，不要修改文件。' }],
    options: { developerContext: 'dev-workbench' },
    taskPathHints: [],
    symbolHints: [],
  })

  assert.equal(policy.memoryMode, 'off')
  assert.equal(policy.reason, 'internal-light-task')
  assert.equal(policy.projectMemory, true)
  assert.equal(policy.sessionMemory, false)
  assert.equal(policy.knowledge, false)
  assert.equal(policy.codeKnowledge, false)
})
