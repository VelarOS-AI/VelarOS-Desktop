import assert from 'node:assert/strict'
import { test } from 'bun:test'
import '../../../shared/extensions'
import { MemoryKinds } from '@shared/constants/storage'
import type { MemoryRecord, MemorySearchResult, MemoryUpsertInput } from '@shared/types'
import { MemoryCurationService } from '../../../main/services/memory/MemoryCurationService'

function createMemoryRecord(input: MemoryUpsertInput, id = input.id ?? 'memory-id'): MemoryRecord {
  const now = Date.now()

  return {
    id,
    kind: input.kind,
    title: input.title,
    summary: input.summary ?? '',
    content: input.content,
    source: input.source ?? '',
    tags: input.tags ?? [],
    metadata: input.metadata ?? {},
    indexStatus: 'ready',
    indexError: '',
    chunkCount: 1,
    indexTextHash: '',
    embeddingProvider: '',
    embeddingModel: '',
    archived: false,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
  }
}

test('upsertCuratedMemory splits oversized manual input with clear boundaries', async () => {
  const savedInputs: MemoryUpsertInput[] = []
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      savedInputs.push(input)
      return createMemoryRecord(input, `memory-${savedInputs.length}`)
    },
  }
  const service = new MemoryCurationService(memoryDomainService as never, {} as never)
  const longContent = Array.from(
    { length: 24 },
    (_, index) => `## 主题 ${index + 1}\n这是一段需要保留但应该拆分边界的项目记忆内容。`.repeat(6)
  ).join('\n\n')

  const result = await service.upsertCuratedMemory(
    {
      kind: MemoryKinds.PROJECT,
      title: '大型项目记忆',
      content: longContent,
      metadata: {
        workspaceRoot: '/repo/app',
      },
    },
    {
      useModelCuration: false,
      curationSource: 'test',
    }
  )

  assert.ok(result.records.length > 1)
  assert.equal(savedInputs.length, result.records.length)
  const groupId = savedInputs[0]?.metadata?.['curationGroupId']
  assert.equal(typeof groupId, 'string')
  savedInputs.forEach((input, index) => {
    assert.equal(input.metadata?.['workspaceRoot'], '/repo/app')
    assert.equal(input.metadata?.['curationPartIndex'], index + 1)
    assert.equal(input.metadata?.['curationPartCount'], savedInputs.length)
    assert.equal(input.metadata?.['curationGroupId'], groupId)
    assert.ok(input.content.length <= 1_900)
  })
})

test('upsertCuratedMemory searches and merges a related existing memory', async () => {
  const existing = createMemoryRecord(
    {
      id: 'existing-memory',
      kind: MemoryKinds.USER,
      title: '用户编辑器偏好',
      summary: '用户偏好使用 Cursor。',
      content: '用户偏好使用 Cursor 作为默认编辑器。',
      tags: ['preference'],
      metadata: {},
    },
    'existing-memory'
  ) as MemorySearchResult
  existing.score = 1
  existing.matchType = 'text'
  existing.snippet = existing.summary

  const savedInputs: MemoryUpsertInput[] = []
  const memoryDomainService = {
    searchMemories: async () => [existing],
    upsertMemory: async (input: MemoryUpsertInput) => {
      savedInputs.push(input)
      return createMemoryRecord(input, input.id)
    },
  }
  const service = new MemoryCurationService(memoryDomainService as never, {} as never)

  const result = await service.upsertCuratedMemory(
    {
      kind: MemoryKinds.USER,
      title: '用户编辑器偏好',
      summary: '用户偏好 Cursor，并希望相关说明简洁。',
      content: '用户偏好使用 Cursor 作为默认编辑器。补充：回复设置相关问题时保持说明简洁。',
      tags: ['preference', 'editor'],
    },
    {
      useModelCuration: false,
      curationSource: 'test',
    }
  )

  assert.equal(result.primary.id, 'existing-memory')
  assert.equal(savedInputs.length, 1)
  assert.equal(savedInputs[0]?.id, 'existing-memory')
  assert.match(savedInputs[0]?.content ?? '', /默认编辑器/)
  assert.match(savedInputs[0]?.content ?? '', /保持说明简洁/)
  assert.equal(savedInputs[0]?.metadata?.['lastMergeReason'], 'title-exact')
})

test('upsertCuratedMemory redacts obvious secrets in deterministic fallback', async () => {
  const savedInputs: MemoryUpsertInput[] = []
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      savedInputs.push(input)
      return createMemoryRecord(input)
    },
  }
  const service = new MemoryCurationService(memoryDomainService as never, {} as never)

  await service.upsertCuratedMemory(
    {
      kind: MemoryKinds.TASK,
      title: '部署环境记录',
      content:
        '部署时发现 API_KEY=sk-1234567890abcdefghijklmnop，password: super-secret-value，需要改为环境变量。',
    },
    {
      useModelCuration: false,
      curationSource: 'test',
    }
  )

  assert.equal(savedInputs.length, 1)
  assert.doesNotMatch(savedInputs[0]?.content ?? '', /sk-1234567890/)
  assert.doesNotMatch(savedInputs[0]?.content ?? '', /super-secret-value/)
  assert.match(savedInputs[0]?.content ?? '', /\[redacted/)
})
