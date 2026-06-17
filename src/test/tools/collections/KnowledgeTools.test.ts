/**
 * @test-meta
 * title: Knowledge tools
 * summary: 工具 · Knowledge：验证搜索工具对索引故障的聚合诊断输出。
 * area: tools
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { MemoryMatchTypes } from '@velaros/core/constants/storage'
import type { KnowledgeRecord, KnowledgeSearchResult } from '@velaros/core/types'
import { knowledgeTools } from '@velaros/memory'

function createKnowledgeRecord(overrides: Partial<KnowledgeRecord> = {}): KnowledgeRecord {
  const now = Date.now()
  return {
    id: 'knowledge-1',
    workspaceRoot: '/repo',
    path: 'README.md',
    title: 'Project docs',
    summary: 'Docs summary',
    content: 'Docs content',
    sourceKind: 'markdown',
    tags: [],
    indexStatus: 'ready',
    indexError: '',
    chunkCount: 1,
    indexTextHash: 'hash',
    embeddingProvider: 'openai',
    embeddingModel: 'text-embedding-3-small',
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
    ...overrides,
  }
}

function createSearchResult(
  overrides: Partial<KnowledgeRecord> = {}
): KnowledgeSearchResult {
  return {
    ...createKnowledgeRecord(overrides),
    score: 0.9,
    matchType: MemoryMatchTypes.TEXT,
    snippet: 'Docs summary',
  }
}

function createToolContext(knowledge: Record<string, unknown>, activeWorkspaceRoot = '/repo') {
  return {
    abortSignal: new AbortController().signal,
    knowledge,
    system: {
      getOverview: () => ({
        activeWorkspaceRoot,
      }),
    },
  } as any
}

test('search_knowledge aggregates repeated embedding issuer index errors', async () => {
  const invalidIssuer =
    'Embedding 请求失败：401 Unauthorized - {"error":{"message":"Your authentication token is not from a valid issuer.","code":"invalid_issuer"}}'
  const ctx = createToolContext({
    searchKnowledge: async () => [
      createSearchResult({ id: 'doc-1', path: 'README.md', indexError: invalidIssuer }),
      createSearchResult({ id: 'doc-2', path: 'docs/setup.md', indexError: invalidIssuer }),
    ],
  })

  const result = (await knowledgeTools.search_knowledge.execute(
    { query: 'setup', limit: 2 },
    ctx
  )) as {
    count: number
    indexIssues: Array<{
      kind: string
      count: number
      actionable: boolean
      guidance: string
    }>
  }

  assert.equal(result.count, 2)
  assert.equal(result.indexIssues.length, 1)
  assert.equal(result.indexIssues[0]?.kind, 'embedding-auth-invalid-issuer')
  assert.equal(result.indexIssues[0]?.count, 2)
  assert.equal(result.indexIssues[0]?.actionable, true)
  assert.match(result.indexIssues[0]?.guidance ?? '', /embedding/)
})
