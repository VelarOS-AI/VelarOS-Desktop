import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../shared/extensions'
import { MemoryChunkBuilder } from '../../../main/storage/memory/MemoryChunkBuilder'
import { MemoryMutationService } from '../../../main/domain/memory/MemoryMutationService'
import { memoryMutationHelper } from '../../../main/domain/memory/MemoryHelper'
import type { MemoryRecord } from '@shared/types'
import { MemoryKinds } from '@shared/constants/storage'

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

  const memoryVectorStore = {
    replaceMemoryChunks: async () => {
      vectorWriteCalls += 1
    },
  } as const

  const service = new MemoryMutationService(
    repository as never,
    embeddingService as never,
    memoryVectorStore as never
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
  let storedRecord: MemoryRecord | null = null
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

  const memoryVectorStore = {
    replaceMemoryChunks: async () => {},
  } as const

  const service = new MemoryMutationService(
    repository as never,
    embeddingService as never,
    memoryVectorStore as never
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
      'src/main/domain/memory/MemoryMutationService.ts',
      'src/main/storage/memory/MemoryChunkBuilder.ts',
      '',
      '任务符号',
      '- MemoryMutationService.indexMemoryRecord',
      '- MemoryChunkBuilder.dev',
      '',
      '验证记录',
      'bun run typecheck',
      'node --test src/test/domain/memory/MemoryMutationService.test.ts',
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
  const service = new MemoryMutationService(repository as never, {} as never, vectorStore as never)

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

test('upsertMemory rejects invalid memory kind values', async () => {
  const service = new MemoryMutationService({} as never, {} as never, {} as never)
  await assert.rejects(
    () =>
      service.upsertMemory({
        kind: 'knowledge',
        title: 't',
        content: 'c',
      } as never),
    (error: unknown) => error instanceof Error && error.message.includes('kind')
  )
})
