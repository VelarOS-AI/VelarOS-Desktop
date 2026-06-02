/**
 * @test-meta
 * title: Context Memory OS
 * summary: 主进程 · Agent：验证全局上下文内存分区会给所有 provider-bound 内容分配固定 zone。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  ContextMemoryOS,
  ContextMemoryZoneIds,
} from '@velaros/agent-runtime'

test('ContextMemoryOS assigns every provider-bound block to one global zone', () => {
  const os = new ContextMemoryOS()
  const messages: ModelMessage[] = [
    { role: 'user', content: 'current task' },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call_1',
          toolName: 'tool_find',
          output: { type: 'text', value: '{"op":"find","pages":[]}' },
        },
      ],
    },
  ]

  const result = os.classify({
    systemPrompt: 'system rules',
    messages,
    toolSchemaChars: { tool_find: 1200 },
    retrievalHandles: [
      { id: 'tool:call_1', summary: 'tool_find result', estimatedChars: 400 },
    ],
  })

  assert.ok(result.blocks.length >= 5)
  assert.equal(result.blocks.every((block) => ContextMemoryZoneIds.includes(block.zone)), true)
  assert.equal(result.blocks.filter((block) => block.zone === 'kernel').length, 1)
  assert.equal(result.blocks.filter((block) => block.zone === 'tool-schemas').length, 1)
  assert.equal(result.blocks.filter((block) => block.zone === 'recent-turns').length, 1)
  assert.equal(result.blocks.filter((block) => block.zone === 'tool-payloads').length, 1)
  assert.equal(result.blocks.filter((block) => block.zone === 'retrieval-index').length, 1)
})
