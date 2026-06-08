/**
 * @test-meta
 * title: 记忆查询服务
 * summary: 领域 · 记忆：验证记忆查询服务的核心行为与回归场景。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { MemoryQuery } from '@velaros/memory-knowledge'

import type { MemoryRecord } from '@velaros/core/types'

function createMemoryRecord(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  const now = Date.now()

  return {
    id: 'memory-1',
    kind: 'session',
    title: '记忆',
    summary: '摘要',
    content: '内容',
    source: 'agent:coding-session',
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

test('searchMemories pushes filtered candidate ids into vector search', async () => {
  let receivedSearchOptions: unknown = null
  let receivedVectorOptions: unknown = null
  let touchedIds: string[] = []

  const repository = {
    searchText: () => [],
    listVectorSearchCandidateIds: (options: unknown) => {
      receivedSearchOptions = options
      return ['memory-2']
    },
    findMemoriesByIds: (ids: string[]) =>
      ids.map((id) =>
        createMemoryRecord({
          id,
          title: `记忆-${id}`,
        })
      ),
    touchMemories: (ids: string[]) => {
      touchedIds = ids
    },
  } as const

  const embeddingService = {
    getRuntimeSelection: () => ({
      provider: 'openai' as const,
      model: 'text-embedding-3-small',
    }),
    embedText: async () => [0.1, 0.2, 0.3],
  } as const

  const memoryVectors = {
    searchSimilarChunks: async (_queryVector: number[], options: unknown) => {
      receivedVectorOptions = options
      return [
        {
          memoryId: 'memory-2',
          chunkId: 'chunk-2',
          content: 'vector snippet',
          distance: 0.1,
        },
      ]
    },
  } as const

  const service = new MemoryQuery(
    repository as any,
    embeddingService as any,
    memoryVectors as any,
  )

  const results = await service.searchMemories('修复记忆检索', {
    source: 'agent:coding-session',
    workspaceRoot: '/repo/app',
    limit: 4,
  })

  assert.deepEqual(receivedSearchOptions, {
    source: 'agent:coding-session',
    workspaceRoot: '/repo/app',
    limit: 4,
  })
  assert.deepEqual(receivedVectorOptions, {
    kinds: undefined,
    memoryIds: ['memory-2'],
    limit: 16,
  })
  assert.deepEqual(touchedIds, ['memory-2'])
  assert.equal(results.length, 1)
  assert.equal(results[0]?.id, 'memory-2')
  assert.equal(results[0]?.matchType, 'vector')
})

test('getMemory throttles repeated access timestamp writes for the same memory', async () => {
  let touchCount = 0
  const repository = {
    findMemoryById: (id: string) => createMemoryRecord({ id }),
    touchMemories: () => {
      touchCount += 1
    },
  } as const
  const service = new MemoryQuery(
    repository as any,
    {} as any,
    {} as any,
  )

  await service.getMemory('memory-1')
  await service.getMemory('memory-1')

  assert.equal(touchCount, 1)
})

test('searchMemories uses bm25-ranked text matches with field-aware snippets', async () => {
  let touchedIds: string[] = []

  const repository = {
    searchText: () => [
      {
        memory_id: 'memory-1',
        title: '缓存命中回归',
        summary: '',
        content: '正文一',
        tags: 'cache',
        rank: -12,
      },
      {
        memory_id: 'memory-2',
        title: '普通回归',
        summary: '只是次优结果',
        content: '正文二',
        tags: 'regression',
        rank: -3,
      },
    ],
    listVectorSearchCandidateIds: () => [],
    findMemoriesByIds: (ids: string[]) =>
      ids.map((id) =>
        createMemoryRecord({
          id,
          title: id === 'memory-1' ? '缓存命中回归' : '普通回归',
          summary: id === 'memory-1' ? '' : '只是次优结果',
          content: id === 'memory-1' ? '正文一' : '正文二',
        })
      ),
    touchMemories: (ids: string[]) => {
      touchedIds = ids
    },
  } as const

  const embeddingService = {
    getRuntimeSelection: () => ({
      provider: 'openai' as const,
      model: 'text-embedding-3-small',
    }),
  } as const

  const memoryVectors = {
    searchSimilarChunks: async () => [],
  } as const

  const service = new MemoryQuery(
    repository as any,
    embeddingService as any,
    memoryVectors as any,
  )

  const results = await service.searchMemories('缓存 命中', {
    limit: 2,
  })

  assert.deepEqual(touchedIds, ['memory-1', 'memory-2'])
  assert.equal(results.length, 2)
  assert.equal(results[0]?.id, 'memory-1')
  assert.equal(results[0]?.matchType, 'text')
  assert.equal(results[0]?.snippet, '缓存命中回归')
  assert.ok((results[0]?.score ?? 0) > (results[1]?.score ?? 0))
})

test('searchMemories penalizes stale memories during final ranking', async () => {
  const now = Date.now()

  const repository = {
    searchText: () => [],
    listVectorSearchCandidateIds: () => ['stale-memory', 'fresh-memory'],
    findMemoriesByIds: (ids: string[]) =>
      ids.map((id) =>
        createMemoryRecord({
          id,
          title: id,
          updatedAt: id === 'fresh-memory'
            ? now - (2 * 24 * 60 * 60 * 1000)
            : now - (180 * 24 * 60 * 60 * 1000),
          lastAccessedAt: id === 'fresh-memory'
            ? now - (6 * 60 * 60 * 1000)
            : now - (60 * 24 * 60 * 60 * 1000),
        })
      ),
    touchMemories: () => {},
  } as const

  const embeddingService = {
    getRuntimeSelection: () => ({
      provider: 'openai' as const,
      model: 'text-embedding-3-small',
    }),
    embedText: async () => [0.1, 0.2, 0.3],
  } as const

  const memoryVectors = {
    searchSimilarChunks: async () => [
      {
        memoryId: 'stale-memory',
        chunkId: 'chunk-1',
        content: 'stale snippet',
        distance: 0.1,
      },
      {
        memoryId: 'fresh-memory',
        chunkId: 'chunk-2',
        content: 'fresh snippet',
        distance: 0.1,
      },
    ],
  } as const

  const service = new MemoryQuery(
    repository as any,
    embeddingService as any,
    memoryVectors as any,
  )

  const results = await service.searchMemories('缓存 命中', {
    limit: 2,
  })

  assert.equal(results.length, 2)
  assert.equal(results[0]?.id, 'fresh-memory')
  assert.ok((results[0]?.score ?? 0) > (results[1]?.score ?? 0))
})
