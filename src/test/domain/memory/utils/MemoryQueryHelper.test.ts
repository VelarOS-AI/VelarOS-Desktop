/**
 * @test-meta
 * title: 记忆查询辅助逻辑
 * summary: 领域 · 记忆：验证记忆查询辅助逻辑的核心行为与回归场景。
 * area: domain
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { memoryQueryHelper } from '@velaros/memory-knowledge'

import { MemoryKinds } from '@velaros/core/constants/storage'
import type { MemoryRecord } from '@velaros/core/types'

function createMemoryRecord(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  const now = Date.now()

  return {
    id: 'memory-1',
    kind: MemoryKinds.USER,
    title: '记忆',
    summary: '',
    content: '内容',
    source: 'manual',
    tags: [],
    metadata: {},
    indexStatus: 'ready',
    indexError: '',
    chunkCount: 1,
    indexTextHash: 'hash',
    embeddingProvider: 'openai',
    embeddingModel: 'text-embedding-3-small',
    archived: false,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
    ...overrides,
  }
}

test('normalizeVectorScore rewards smaller cosine distances', () => {
  assert.equal(memoryQueryHelper.normalizeVectorScore(0), 1)
  assert.equal(memoryQueryHelper.normalizeVectorScore(1), 0.5)
  assert.equal(memoryQueryHelper.normalizeVectorScore(2), 0)

  assert.ok(
    memoryQueryHelper.normalizeVectorScore(0.2) >
      memoryQueryHelper.normalizeVectorScore(0.8)
  )
})

test('normalizeTextScore rewards lower bm25 rank', () => {
  const better = memoryQueryHelper.normalizeTextScore(-12, -12, -3, 0, 2)
  const worse = memoryQueryHelper.normalizeTextScore(-3, -12, -3, 1, 2)

  assert.ok(better > worse)
  assert.equal(better, 1)
  assert.ok(worse < 0.2)
})

test('buildTextMatchSnippet prefers the matching high-signal field', () => {
  const snippet = memoryQueryHelper.buildTextMatchSnippet('缓存 命中', {
    title: '缓存命中回归',
    summary: '这是一段摘要',
    content: '这里有一段更长的正文内容',
    tags: 'memory retrieval',
  })

  assert.equal(snippet, '缓存命中回归')
})

test('freshness score prefers recently accessed memories', () => {
  const now = Date.now()
  const freshMemory = createMemoryRecord({
    updatedAt: now - (2 * 24 * 60 * 60 * 1000),
    lastAccessedAt: now - (12 * 60 * 60 * 1000),
  })
  const staleMemory = createMemoryRecord({
    updatedAt: now - (120 * 24 * 60 * 60 * 1000),
    lastAccessedAt: now - (45 * 24 * 60 * 60 * 1000),
  })

  const freshScore = memoryQueryHelper.calculateFreshnessScore(freshMemory, now)
  const staleScore = memoryQueryHelper.calculateFreshnessScore(staleMemory, now)

  assert.ok(freshScore > staleScore)
  assert.ok(
    memoryQueryHelper.applyFreshnessScore(1, freshScore) >
      memoryQueryHelper.applyFreshnessScore(1, staleScore)
  )
})
