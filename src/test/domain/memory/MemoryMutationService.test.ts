/**
 * @test-meta
 * title: 记忆变更服务
 * summary: 领域 · 记忆：验证记忆变更服务的核心行为与回归场景。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { MemoryKinds } from '@velaros/core/constants/storage'
import { AppError } from '@velaros/core/error'
import type { MemoryRecord } from '@velaros/core/types'
import { MemoryChunkBuilder, MemoryMutation, memoryMutationHelper } from '@velaros/memory'

function createMemoryRecord(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  const now = Date.now()

  return {
    id: 'memory-1',
    kind: MemoryKinds.PROJECT,
    title: '稳定记忆',
    summary: '',
    content: '同一段内容',
    source: 'manual',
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
    ...overrides,
  }
}

test('upsertMemory skips reindex when content hash and embedding runtime are unchanged', async () => {
  const baseRecord = createMemoryRecord()
  let storedRecord = {
    ...baseRecord,
    indexTextHash: memoryMutationHelper.buildIndexTextHash(
      MemoryChunkBuilder.buildIndexSource(baseRecord)
    ),
  }

  let upsertCalls = 0
  let embedCalls = 0
  let vectorWriteCalls = 0

  const repository = {
    findMemoryById: () => ({ ...storedRecord }),
    upsertMemory: (record: MemoryRecord) => {
      upsertCalls += 1
      storedRecord = { ...record }
    },
  } as const

  const embeddingService = {
    getRuntimeSelection: () => ({
      provider: 'openai' as const,
      model: 'text-embedding-3-small',
    }),
    embedTexts: async () => {
      embedCalls += 1
      return [[0.1, 0.2]]
    },
  } as const

  const memoryVectors = {
    replaceMemoryChunks: async () => {
      vectorWriteCalls += 1
    },
  } as const

  const service = new MemoryMutation(
    repository as any,
    embeddingService as any,
    memoryVectors as any
  )

  const result = await service.upsertMemory({
    id: storedRecord.id,
    kind: storedRecord.kind,
    title: storedRecord.title,
    summary: storedRecord.summary,
    content: storedRecord.content,
    source: storedRecord.source,
    tags: storedRecord.tags,
    metadata: storedRecord.metadata,
  })

  assert.equal(upsertCalls, 1)
  assert.equal(embedCalls, 0)
  assert.equal(vectorWriteCalls, 0)
  assert.equal(result.indexStatus, 'ready')
  assert.equal(result.embeddingProvider, 'openai')
  assert.equal(result.embeddingModel, 'text-embedding-3-small')
  assert.equal(result.indexTextHash, storedRecord.indexTextHash)
})

test('upsertMemory indexes structured memory chunks for vector retrieval', async () => {
  let storedRecord: Nullable<MemoryRecord> = null
  let storedChunks: Array<{ chunkIndex: number; content: string }> = []
  let embeddedTexts: string[] = []

  const repository = {
    findMemoryById: (id: string) => (storedRecord?.id === id ? { ...storedRecord } : null),
    upsertMemory: (record: MemoryRecord) => {
      storedRecord = { ...record }
    },
    replaceChunks: (_memoryId: string, chunks: Array<{ chunkIndex: number; content: string }>) => {
      storedChunks = chunks.map((chunk) => ({ ...chunk }))
    },
    updateIndexState: (
      memoryId: string,
      indexStatus: MemoryRecord['indexStatus'],
      indexError: string,
      chunkCount: number,
      updatedAt: number
    ) => {
      if (!storedRecord || storedRecord.id !== memoryId) return
      storedRecord = {
        ...storedRecord,
        indexStatus,
        indexError,
        chunkCount,
        updatedAt,
      }
    },
  } as const

  const embeddingService = {
    getRuntimeSelection: () => ({
      provider: 'openai' as const,
      model: 'text-embedding-3-small',
    }),
    embedTexts: async (texts: string[]) => {
      embeddedTexts = [...texts]
      return texts.map(() => [0.1, 0.2, 0.3])
    },
  } as const

  const memoryVectors = {
    replaceMemoryChunks: async () => {},
  } as const

  const service = new MemoryMutation(
    repository as any,
    embeddingService as any,
    memoryVectors as any
  )

  const result = await service.upsertMemory({
    id: 'task-memory-1',
    kind: 'task',
    title: '任务：重构记忆检索',
    summary: '已验证的实现路径：重构记忆检索',
    content: [
      '任务',
      '把记忆向量索引改成结构化分块。',
      '',
      '最新变更路径',
      'packages/memory/src/memory/domain/Mutation.ts',
      'packages/memory/src/memory/storage/Vectors.ts',
      '',
      '任务符号',
      '- MemoryMutation.indexMemoryRecord',
      '- MemoryChunkBuilder.dev',
      '',
      '验证记录',
      'bun run typecheck',
      'bun test src/test/domain/memory/MemoryMutation.test.ts',
    ].join('\n'),
    source: 'agent:task-memory',
    tags: ['coding', 'task-memory'],
    metadata: {
      workspaceRoot: '/Users/mac/vela',
      taskKey: 'refactor-memory-indexing',
    },
  })

  assert.equal(result.indexStatus, 'ready')
  assert.equal(result.chunkCount, storedChunks.length)
  assert.deepEqual(
    storedChunks.map((chunk) => chunk.content),
    embeddedTexts
  )
  assert.ok(embeddedTexts.some((chunk) => chunk.includes('区块: 最新变更路径')))
  assert.ok(embeddedTexts.some((chunk) => chunk.includes('区块: 任务符号')))
  assert.ok(embeddedTexts.every((chunk) => chunk.includes('记忆标题: 任务：重构记忆检索')))
})

test('upsertMemory keeps text chunks but skips vector writes when embedding is not allowed', async () => {
  let storedRecord: Nullable<MemoryRecord> = null
  let storedChunks: Array<{ chunkIndex: number; content: string }> = []
  let vectorWriteCalls = 0

  const repository = {
    findMemoryById: (id: string) => (storedRecord?.id === id ? { ...storedRecord } : null),
    upsertMemory: (record: MemoryRecord) => {
      storedRecord = { ...record }
    },
    replaceChunks: (_memoryId: string, chunks: Array<{ chunkIndex: number; content: string }>) => {
      storedChunks = chunks.map((chunk) => ({ ...chunk }))
    },
    updateIndexState: (
      memoryId: string,
      indexStatus: MemoryRecord['indexStatus'],
      indexError: string,
      chunkCount: number,
      updatedAt: number
    ) => {
      if (!storedRecord || storedRecord.id !== memoryId) return
      storedRecord = {
        ...storedRecord,
        indexStatus,
        indexError,
        chunkCount,
        updatedAt,
      }
    },
  } as const

  const embeddingService = {
    getRuntimeSelection: () => ({
      provider: 'openai' as const,
      model: 'text-embedding-3-small',
    }),
    embedTexts: async () => {
      throw new AppError('PERMISSION', 'Embedding 只能由用户动作或回答生成链路触发。')
    },
  } as const

  const memoryVectors = {
    replaceMemoryChunks: async () => {
      vectorWriteCalls += 1
    },
  } as const

  const service = new MemoryMutation(
    repository as any,
    embeddingService as any,
    memoryVectors as any
  )

  const result = await service.upsertMemory({
    id: 'auto-memory-1',
    kind: 'session',
    title: '自动记忆',
    summary: '',
    content: '自动路径只能写文本索引，不能触发 embedding。',
    source: 'agent:auto',
    tags: [],
    metadata: {},
  })

  assert.equal(vectorWriteCalls, 0)
  assert.ok(storedChunks.length > 0)
  assert.equal(result.indexStatus, 'partial')
  assert.match(result.indexError, /用户动作或回答生成链路/)
})

test('deleteMemoriesAfterCheckpoint deletes session-scoped candidates', async () => {
  const deletedFromRepository: string[] = []
  const deletedFromVectorStore: string[] = []
  const candidates = [
    createMemoryRecord({
      id: 'memory-1',
      source: 'chat:session-1',
      metadata: { sessionId: 'session-1' },
    }),
    createMemoryRecord({
      id: 'memory-2',
      source: 'chat:session-1',
      metadata: { sessionId: 'session-1' },
    }),
  ]
  const repository = {
    listSessionMemoriesChangedAfterCheckpoint: (sessionId: string, cutoffTimestamp: number) => {
      assert.equal(sessionId, 'session-1')
      assert.equal(cutoffTimestamp, 2_000)
      return candidates
    },
    findMemoryById: (id: string) => candidates.find((memory) => memory.id === id) ?? null,
    deleteMemory: (id: string) => {
      deletedFromRepository.push(id)
    },
  }
  const vectorStore = {
    deleteMemory: async (id: string) => {
      deletedFromVectorStore.push(id)
    },
  }
  const service = new MemoryMutation(repository as any, {} as any, vectorStore as any)

  const result = await service.deleteMemoriesAfterCheckpoint({
    sessionId: 'session-1',
    cutoffTimestamp: 2_000,
  })

  assert.deepEqual(result, {
    deleted: 2,
    memoryIds: ['memory-1', 'memory-2'],
  })
  assert.deepEqual(deletedFromVectorStore, ['memory-1', 'memory-2'])
  assert.deepEqual(deletedFromRepository, ['memory-1', 'memory-2'])
})

test('deleteMemoriesAfterCheckpoint limits deletion to workspace context when provided', async () => {
  const deletedFromRepository: string[] = []
  const deletedFromVectorStore: string[] = []
  const candidates = [
    createMemoryRecord({
      id: 'memory-alpha',
      source: 'chat:session-1',
      metadata: { sessionId: 'session-1', workspaceContextId: 'ctx-alpha' },
    }),
    createMemoryRecord({
      id: 'memory-beta',
      source: 'chat:session-1',
      metadata: { sessionId: 'session-1', workspaceContextId: 'ctx-beta' },
    }),
    createMemoryRecord({
      id: 'memory-legacy',
      source: 'chat:session-1',
      metadata: { sessionId: 'session-1' },
    }),
  ]
  const repository = {
    listSessionMemoriesChangedAfterCheckpoint: (sessionId: string, cutoffTimestamp: number) => {
      assert.equal(sessionId, 'session-1')
      assert.equal(cutoffTimestamp, 2_000)
      return candidates
    },
    findMemoryById: (id: string) => candidates.find((memory) => memory.id === id) ?? null,
    deleteMemory: (id: string) => {
      deletedFromRepository.push(id)
    },
  }
  const vectorStore = {
    deleteMemory: async (id: string) => {
      deletedFromVectorStore.push(id)
    },
  }
  const service = new MemoryMutation(repository as any, {} as any, vectorStore as any)

  const result = await service.deleteMemoriesAfterCheckpoint({
    sessionId: 'session-1',
    workspaceContextId: 'ctx-alpha',
    cutoffTimestamp: 2_000,
  } as any)

  assert.deepEqual(result, {
    deleted: 1,
    memoryIds: ['memory-alpha'],
  })
  assert.deepEqual(deletedFromVectorStore, ['memory-alpha'])
  assert.deepEqual(deletedFromRepository, ['memory-alpha'])
})

test('upsertMemory rejects invalid memory kind values', async () => {
  const service = new MemoryMutation({} as any, {} as any, {} as any)
  await assert.rejects(
    () =>
      service.upsertMemory({
        kind: 'knowledge',
        title: 't',
        content: 'c',
      } as any),
    (error: any) => error instanceof Error && error.message.includes('kind')
  )
})
