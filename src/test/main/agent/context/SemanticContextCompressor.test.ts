/**
 * @test-meta
 * title: Semantic Context Compressor
 * summary: 主进程 · Agent：验证模型辅助压缩会接受严格 JSON 摘要并保留 payload handle。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { SemanticContextCompressor } from '@velaros/agent-runtime'

test('SemanticContextCompressor accepts strict summary JSON and exposes retained handles', async () => {
  const compressor = new SemanticContextCompressor({
    summarize: async () => JSON.stringify({
      summary: 'User wants context compiler refactor.',
      retainedHandles: ['tool:call_1'],
      droppedHandles: [],
      decisions: ['Use global memory zones.'],
      openTasks: ['Implement compiler skeleton.'],
      verificationState: ['No code verification yet.'],
      risks: ['Provider token estimates are approximate.'],
    }),
  })

  const result = await compressor.compress({
    targetChars: 2000,
    olderMessages: [{ role: 'user', content: 'long old context' }],
    payloadManifests: [{ handleId: 'tool:call_1', summary: 'tool payload' }],
    signal: new AbortController().signal,
  })

  assert.equal(result.ok, true)
  assert.match(result.summary, /context compiler/)
  assert.deepEqual(result.retainedHandles, ['tool:call_1'])
})
