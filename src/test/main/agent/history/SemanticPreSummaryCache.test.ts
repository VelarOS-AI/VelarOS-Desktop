/**
 * @test-meta
 * title: SemanticPreSummaryCache
 * summary: 75% 异步语义预摘要跨轮缓存。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { SemanticPreSummaryCache } from '@velaros/agent-runtime'

test('SemanticPreSummaryCache stores and retrieves compacted history by hash', () => {
  const cache = new SemanticPreSummaryCache()
  const history: ModelMessage[] = [{ role: 'user', content: 'hello' }]
  const compacted: ModelMessage[] = [
    { role: 'assistant', content: '[summary]' },
    { role: 'user', content: 'hello' },
  ]
  const hash = cache.buildHistoryHash(history)

  assert.equal(cache.get(hash), null)
  cache.set(hash, compacted)
  assert.deepEqual(cache.get(hash), compacted)
  cache.clear()
  assert.equal(cache.get(hash), null)
})
