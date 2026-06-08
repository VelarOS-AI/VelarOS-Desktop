/**
 * @test-meta
 * title: 知识查询服务
 * summary: 领域 · 知识：验证知识查询命中后的访问时间写入节流。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { KnowledgeQuery } from '@velaros/memory-knowledge'

import type { KnowledgeRecord } from '@velaros/core/types'

function createKnowledgeRecord(overrides: Partial<KnowledgeRecord> = {}): KnowledgeRecord {
  const now = Date.now()
  return {
    id: 'knowledge-1',
    workspaceRoot: '/repo',
    path: 'README.md',
    title: '知识',
    summary: '摘要',
    content: '内容',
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

test('searchKnowledge throttles repeated access timestamp writes for the same document', async () => {
  let touchCount = 0
  const repository = {
    searchText: () => [
      {
        document_id: 'knowledge-1',
        title: '知识',
        summary: '摘要',
        content: '内容',
        path: 'README.md',
        tags: '',
        rank: -1,
      },
    ],
    listVectorSearchCandidateIds: () => [],
    findKnowledgeByIds: (ids: string[]) => ids.map((id) => createKnowledgeRecord({ id })),
    touchKnowledge: () => {
      touchCount += 1
    },
  } as const
  const query = new KnowledgeQuery(
    repository as any,
    {
      getRuntimeSelection: () => ({
        provider: 'openai',
        model: 'text-embedding-3-small',
      }),
    } as any,
    {} as any,
  )

  await query.searchKnowledge('知识', { workspaceRoot: '/repo', limit: 1 })
  await query.searchKnowledge('知识', { workspaceRoot: '/repo', limit: 1 })

  assert.equal(touchCount, 1)
})
