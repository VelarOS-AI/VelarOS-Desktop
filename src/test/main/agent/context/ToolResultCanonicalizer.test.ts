/**
 * @test-meta
 * title: Tool Result Canonicalizer
 * summary: 主进程 · Agent：验证相同工具结果会按内容寻址去重，并复用同一份 payload 引用。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  InMemoryContextPayloadStore,
  ToolResultCanonicalizer,
} from '@velaros/agent-runtime'

test('ToolResultCanonicalizer references duplicate serialized payloads by hash', async () => {
  const store = new InMemoryContextPayloadStore()
  const canonicalizer = new ToolResultCanonicalizer(store)

  const first = await canonicalizer.canonicalize({
    sessionId: 's1',
    toolCallId: 'call_1',
    toolName: 'tool_find',
    serializedResult: '{"op":"find","pages":[]}',
  })
  const second = await canonicalizer.canonicalize({
    sessionId: 's1',
    toolCallId: 'call_2',
    toolName: 'tool_find',
    serializedResult: '{"op":"find","pages":[]}',
  })

  assert.equal(first.action, 'inline')
  assert.equal(second.action, 'dedupe-reference')
  assert.equal(second.visible.sameAsToolCallId, 'call_1')
  assert.equal((await store.listForSession('s1')).length, 1)
})
