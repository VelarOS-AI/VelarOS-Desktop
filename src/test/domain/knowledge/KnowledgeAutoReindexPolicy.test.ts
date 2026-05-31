/**
 * @test-meta
 * title: 知识自动重建索引策略
 * summary: 领域 · 知识：验证知识自动重建索引策略的核心行为与回归场景。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type {
  KnowledgeFileIndexRecord,
  KnowledgeRecord,
  KnowledgeWorkspaceFileEntry,
} from '@velaros/memory-knowledge'
import {
  KnowledgeDomain,
  KnowledgeIngestion,
  KnowledgeMaintenance,
} from '@velaros/memory-knowledge'

function createKnowledgeRecord(overrides: Partial<KnowledgeRecord> = {}): KnowledgeRecord {
  const now = Date.now()

  return {
    id: 'knowledge-1',
    workspaceRoot: '/repo',
    path: 'README.md',
    title: 'README',
    summary: '',
    content: 'stable content',
    sourceKind: 'markdown',
    tags: [],
    indexStatus: 'ready',
    indexError: '',
    chunkCount: 1,
    indexTextHash: 'indexed-hash',
    embeddingProvider: 'openai',
    embeddingModel: 'text-embedding-3-small',
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
    ...overrides,
  }
}

function createWorkspaceFile(
  overrides: Partial<KnowledgeWorkspaceFileEntry> = {}
): KnowledgeWorkspaceFileEntry {
  return {
    workspaceRoot: '/repo',
    absolutePath: '/repo/README.md',
    path: 'README.md',
    sourceKind: 'markdown',
    fileSize: 14,
    modifiedAt: 1_000,
    ...overrides,
  }
}

function createFileIndexRecord(
  file: KnowledgeWorkspaceFileEntry,
  overrides: Partial<KnowledgeFileIndexRecord> = {}
): KnowledgeFileIndexRecord {
  const now = Date.now()

  return {
    knowledgeId: 'knowledge-1',
    workspaceRoot: file.workspaceRoot,
    path: file.path,
    sourceKind: file.sourceKind,
    fileSize: file.fileSize,
    modifiedAt: file.modifiedAt,
    contentHash: 'content-hash',
    indexRuntimeKey: 'knowledge-chunk-builder:v2::openai::text-embedding-3-small',
    createdAt: now,
    updatedAt: now,
    lastSeenAt: now,
    ...overrides,
  }
}

test('searchKnowledge is read-only and does not sync or reindex knowledge', async () => {
  let documentSyncCalls = 0
  let codeSyncCalls = 0
  let queryOptions: unknown = null

  const domain = new KnowledgeDomain(
    {
      ensureWorkspaceSynced: async () => {
        documentSyncCalls += 1
        throw new Error('search must not sync workspace knowledge')
      },
      syncCodeCandidates: async () => {
        codeSyncCalls += 1
        throw new Error('search must not sync code knowledge')
      },
    } as any,
    {
      searchKnowledge: async (_query: string, options: unknown) => {
        queryOptions = options
        return []
      },
    } as any,
    {} as any,
    {} as any
  )

  const result = await domain.searchKnowledge('Dev Workbench', {
    workspaceRoot: '/repo',
    sourceKinds: ['markdown', 'code'],
    pathHints: ['src/App.tsx'],
    symbolHints: ['App'],
  })

  assert.deepEqual(result, [])
  assert.equal(documentSyncCalls, 0)
  assert.equal(codeSyncCalls, 0)
  assert.deepEqual(queryOptions, {
    workspaceRoot: '/repo',
    sourceKinds: ['markdown', 'code'],
    pathHints: ['src/App.tsx'],
    symbolHints: ['App'],
  })
})

test('workspace sync marks automatic reindex as blocked instead of calling reindex', async () => {
  const file = createWorkspaceFile()
  const existing = createKnowledgeRecord()
  const snapshot = createFileIndexRecord(file)

  let reindexCalls = 0
  let prepareCalls = 0
  let fileIndexWrites = 0

  const ingestion = new KnowledgeIngestion(
    {
      listKnowledgeByWorkspaceRoot: () => [existing],
      listFileIndexByWorkspaceRoot: () => [snapshot],
      upsertFileIndex: () => {
        fileIndexWrites += 1
      },
    } as any,
    {
      listDocumentFiles: async () => [file],
      prepareDocument: async () => {
        prepareCalls += 1
        return null
      },
    } as any,
    {
      getCurrentIndexRuntime: () => ({
        provider: 'openai',
        model: 'text-embedding-3-large',
        indexRuntimeKey: 'knowledge-chunk-builder:v2::openai::text-embedding-3-large',
      }),
      reindexKnowledge: async () => {
        reindexCalls += 1
        throw new Error('automatic reindex is forbidden')
      },
      deleteKnowledge: async () => {
        throw new Error('active knowledge must not be deleted')
      },
    } as any
  )

  const result = await ingestion.syncWorkspace('/repo', { force: true })

  assert.equal(result.scanned, 1)
  assert.equal(result.upserted, 0)
  assert.equal(result.reindexed, 0)
  assert.equal(result.reindexBlocked, 1)
  assert.equal(result.removed, 0)
  assert.equal(result.skipped, 0)
  assert.equal(reindexCalls, 0)
  assert.equal(prepareCalls, 0)
  assert.equal(fileIndexWrites, 0)
})

test('startup maintenance does not reindex knowledge automatically', async () => {
  const maintenance = new KnowledgeMaintenance(
    {
      listKnowledgeForReindex: () => {
        throw new Error('startup maintenance must not enumerate reindex candidates')
      },
    } as any,
    {
      reindexKnowledge: async () => {
        throw new Error('startup maintenance must not reindex knowledge')
      },
    } as any,
    {} as any
  )

  const result = await maintenance.runStartupMaintenance()

  assert.deepEqual(result, {
    reindexedDocuments: 0,
    failedReindexes: 0,
  })
})
