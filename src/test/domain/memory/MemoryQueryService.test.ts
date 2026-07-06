/**
 * @test-meta
 * title: 记忆查询服务
 * summary: 领域 · 记忆：验证记忆查询服务的核心行为与回归场景。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { MemoryConfig } from '@velaros/core/constants/storage'
import type { MemoryRecord } from '@velaros/core/types'
import { MemoryQuery, MemoryRepositoryHelper, mergeHybridCandidates } from '@velaros/memory'

function createMemoryRecord(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  const now = Date.now()

  return {
    id: 'memory-1',
    kind: 'fact',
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

test('shared hybrid query helper merges text and vector candidates by id', () => {
  const merged = mergeHybridCandidates(
    new Map([
      [
        'memory-1',
        { id: 'memory-1', score: 0.6, snippet: 'text snippet', matchType: 'text' },
      ],
    ]),
    new Map([
      [
        'memory-1',
        { id: 'memory-1', score: 0.8, snippet: 'vector snippet', matchType: 'vector' },
      ],
    ])
  )

  assert.equal(merged.get('memory-1')?.matchType, 'hybrid')
  assert.equal(merged.get('memory-1')?.snippet, 'text snippet')
  assert.equal(
    Number(merged.get('memory-1')?.score.toFixed(3)),
    Number((0.8 * MemoryConfig.VECTOR_WEIGHT + 0.6 * MemoryConfig.TEXT_WEIGHT).toFixed(3))
  )
})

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

test('searchMemories filters same-session abandoned future memories by lineage', async () => {
  let touchedIds: string[] = []
  const repository = {
    searchText: () => [
      {
        memory_id: 'visible-parent',
        title: '父分支旧记忆',
        summary: '',
        content: '同一历史内的旧记忆',
        tags: 'coding',
        rank: -10,
      },
      {
        memory_id: 'abandoned-future',
        title: '旧未来记忆',
        summary: '',
        content: '已经被线性回退放弃的未来',
        tags: 'coding',
        rank: -11,
      },
      {
        memory_id: 'other-session',
        title: '其他会话记忆',
        summary: '',
        content: '其他会话不受当前 lineage 限制',
        tags: 'coding',
        rank: -12,
      },
    ],
    listVectorSearchCandidateIds: () => [],
    findMemoriesByIds: (ids: string[]) =>
      ids.map((id) => {
        if (id === 'visible-parent') return createMemoryRecord({
            id,
            title: '父分支旧记忆',
            metadata: {
              sourceSessionId: 'session-1',
              sessionLineage: {
                schemaVersion: 1,
                sessionId: 'session-1',
                branchId: 'branch-main',
              },
            },
            createdAt: 100,
            updatedAt: 100,
          })

        if (id === 'abandoned-future') return createMemoryRecord({
            id,
            title: '旧未来记忆',
            metadata: {
              sourceSessionId: 'session-1',
              sessionLineage: {
                schemaVersion: 1,
                sessionId: 'session-1',
                branchId: 'branch-old-future',
              },
            },
            createdAt: 300,
            updatedAt: 300,
          })

        return createMemoryRecord({
          id,
          title: '其他会话记忆',
          metadata: {
            sourceSessionId: 'session-2',
            sessionLineage: {
              schemaVersion: 1,
              sessionId: 'session-2',
              branchId: 'branch-old-future',
            },
          },
          createdAt: 300,
          updatedAt: 300,
        })
      }),
    touchMemories: (ids: string[]) => {
      touchedIds = ids
    },
  } as const

  const service = new MemoryQuery(
    repository as any,
    {
      getRuntimeSelection: () => ({
        provider: 'openai' as const,
        model: 'text-embedding-3-small',
      }),
    } as any,
    {
      searchSimilarChunks: async () => [],
    } as any,
  )

  const results = await service.searchMemories('旧未来', {
    limit: 5,
    sessionLineage: {
      sessionId: 'session-1',
      activeBranchId: 'branch-child',
      visibleBranchIds: ['branch-child', 'branch-main'],
      activeCheckpointId: 'cp-1',
      cutoffTimestamp: 200,
    },
  })

  assert.deepEqual(results.map((result) => result.id), ['visible-parent', 'other-session'])
  assert.deepEqual(touchedIds, ['visible-parent', 'other-session'])
})

test('searchMemories scopes memories to the requested space scope plus global', async () => {
  let touchedIds: string[] = []
  // memory-alpha:  当前空间 scope → 可见
  // memory-beta:   别的空间 scope → 过滤掉
  // memory-global: global 类型 → 任何空间都可见
  const scopeById: Record<string, string> = {
    'memory-alpha': 'project:/repo/foo',
    'memory-beta': 'project:/repo/bar',
    'memory-global': 'global',
  }
  const repository = {
    searchText: () => [
      { memory_id: 'memory-alpha', title: 'alpha', summary: '', content: 'a', tags: 'workspace', rank: -10 },
      { memory_id: 'memory-beta', title: 'beta', summary: '', content: 'b', tags: 'workspace', rank: -11 },
      { memory_id: 'memory-global', title: 'global', summary: '', content: 'g', tags: 'workspace', rank: -12 },
    ],
    listVectorSearchCandidateIds: () => [],
    findMemoriesByIds: (ids: string[]) =>
      ids.map((id) =>
        createMemoryRecord({
          id,
          title: id,
          metadata: { scope: scopeById[id] ?? 'system' },
        })
      ),
    touchMemories: (ids: string[]) => {
      touchedIds = ids
    },
  } as const

  const service = new MemoryQuery(
    repository as any,
    {
      getRuntimeSelection: () => ({
        provider: 'openai' as const,
        model: 'text-embedding-3-small',
      }),
    } as any,
    {
      searchSimilarChunks: async () => [],
    } as any,
  )

  const results = await service.searchMemories('workspace', {
    limit: 5,
    scope: 'project:/repo/foo',
  } as any)

  assert.deepEqual(results.map((result) => result.id), ['memory-alpha', 'memory-global'])
  assert.deepEqual(touchedIds, ['memory-alpha', 'memory-global'])
})

test('memory scope SQL filters to the requested scope plus global', () => {
  const helper = new MemoryRepositoryHelper()

  const scope = helper.buildMemoryScopeWhereClause({
    scope: ' project:/repo/foo ',
  } as any)

  assert.match(
    scope.sql,
    /json_extract\(metadata_json, '\$\.scope'\) = \? OR json_extract\(metadata_json, '\$\.scope'\) = \?/u
  )
  assert.deepEqual(scope.params, ['project:/repo/foo', 'global'])
})

test('searchMemories scopes a folder view to member sessions plus global', async () => {
  let touchedIds: string[] = []
  // alpha/beta: 本文件夹两个成员会话产出的 fact；outsider: 别的会话；global: 全局偏好
  const metaById: Record<string, Record<string, unknown>> = {
    'memory-alpha': { scope: 'system', sourceSessionId: 'member-1' },
    'memory-beta': { scope: 'project:/repo/foo', sourceSessionId: 'member-2' },
    'memory-outsider': { scope: 'system', sourceSessionId: 'other-session' },
    'memory-global': { scope: 'global', sourceSessionId: 'anyone' },
  }
  const repository = {
    searchText: () =>
      Object.keys(metaById).map((id, i) => ({
        memory_id: id,
        title: id,
        summary: '',
        content: id,
        tags: 'folder',
        rank: -10 - i,
      })),
    listVectorSearchCandidateIds: () => [],
    findMemoriesByIds: (ids: string[]) =>
      ids.map((id) => createMemoryRecord({ id, title: id, metadata: metaById[id] ?? {} })),
    touchMemories: (ids: string[]) => {
      touchedIds = ids
    },
  } as const

  const service = new MemoryQuery(
    repository as any,
    { getRuntimeSelection: () => ({ provider: 'openai' as const, model: 'text-embedding-3-small' }) } as any,
    { searchSimilarChunks: async () => [] } as any,
  )

  const results = await service.searchMemories('folder', {
    limit: 10,
    sourceSessionIds: ['member-1', 'member-2'],
  } as any)

  assert.deepEqual(results.map((r) => r.id), ['memory-alpha', 'memory-beta', 'memory-global'])
  assert.deepEqual(touchedIds, ['memory-alpha', 'memory-beta', 'memory-global'])
})

test('memory folder SQL filters to member sessions plus global', () => {
  const helper = new MemoryRepositoryHelper()

  const scope = helper.buildMemoryScopeWhereClause({
    sourceSessionIds: [' member-1 ', 'member-2', '  '],
  } as any)

  assert.match(
    scope.sql,
    /json_extract\(metadata_json, '\$\.scope'\) = \? OR json_extract\(metadata_json, '\$\.sourceSessionId'\) IN \(\?, \?\)/u
  )
  assert.deepEqual(scope.params, ['global', 'member-1', 'member-2'])
})
