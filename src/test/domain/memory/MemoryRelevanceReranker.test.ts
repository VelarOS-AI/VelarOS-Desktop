/**
 * @test-meta
 * title: 记忆相关性重排器
 * summary: 领域 · 记忆：验证 LLM 相关性重排的选择、降级、噪声过滤与边界行为。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { MemoryRecord, MemorySearchResult } from '@velaros/core/types'
import { MemoryRelevanceReranker, type MemorySelectFn } from '@velaros/memory'

function createResult(id: string, overrides: Partial<MemorySearchResult> = {}): MemorySearchResult {
  const now = Date.now()
  const base: MemoryRecord = {
    id,
    kind: 'preference',
    title: `title-${id}`,
    summary: `summary-${id}`,
    content: `content-${id}`,
    source: 'chat',
    tags: [],
    metadata: {},
    indexStatus: 'ready',
    indexError: '',
    chunkCount: 1,
    indexTextHash: '',
    embeddingProvider: 'openai',
    embeddingModel: 'text-embedding-3-small',
    archived: false,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
  }

  return { ...base, score: 0.5, matchType: 'vector', snippet: `snippet-${id}`, ...overrides }
}

const candidates = [createResult('a'), createResult('b'), createResult('c'), createResult('d')]

test('rerank moves selected memories to the top in model order, keeps the rest, respects limit', async () => {
  const select: MemorySelectFn = async () => ['c', 'a']
  const reranker = new MemoryRelevanceReranker(select)

  const result = await reranker.rerank('query', candidates, { limit: 3 })

  assert.deepEqual(
    result.map((memory) => memory.id),
    ['c', 'a', 'b']
  )
})

test('rerank falls back to original order when the selector returns nothing', async () => {
  const select: MemorySelectFn = async () => []
  const reranker = new MemoryRelevanceReranker(select)

  const result = await reranker.rerank('query', candidates, { limit: 2 })

  assert.deepEqual(
    result.map((memory) => memory.id),
    ['a', 'b']
  )
})

test('rerank degrades to original order when the selector throws', async () => {
  const select: MemorySelectFn = async () => {
    throw new Error('model unavailable')
  }
  const reranker = new MemoryRelevanceReranker(select)

  const result = await reranker.rerank('query', candidates)

  assert.deepEqual(
    result.map((memory) => memory.id),
    ['a', 'b', 'c', 'd']
  )
})

test('rerank forwards recent tools and ignores ids outside the candidate set', async () => {
  let forwardedTools: readonly string[] = []
  const select: MemorySelectFn = async (input) => {
    forwardedTools = input.recentTools
    return ['ghost', 'b']
  }
  const reranker = new MemoryRelevanceReranker(select)

  const result = await reranker.rerank('query', candidates, { recentTools: ['grep', 'edit'] })

  assert.deepEqual(forwardedTools, ['grep', 'edit'])
  assert.deepEqual(
    result.map((memory) => memory.id),
    ['b', 'a', 'c', 'd']
  )
})

test('rerank skips the selector for blank query or too-few candidates', async () => {
  let called = false
  const select: MemorySelectFn = async () => {
    called = true
    return ['a']
  }
  const reranker = new MemoryRelevanceReranker(select)

  const blank = await reranker.rerank('   ', candidates)
  const single = await reranker.rerank('query', [createResult('only')])

  assert.equal(called, false)
  assert.deepEqual(
    blank.map((memory) => memory.id),
    ['a', 'b', 'c', 'd']
  )
  assert.deepEqual(
    single.map((memory) => memory.id),
    ['only']
  )
})
