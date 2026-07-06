/**
 * @test-meta
 * title: 记忆整理流水线
 * summary: 领域 · 记忆：验证 package 级记忆整理流水线的确定性整理行为。
 * area: domain-memory
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { MemoryKinds } from '@velaros/core/constants/storage'
import type { MemoryRecord, MemoryUpsertInput } from '@velaros/core/types'
import {
  buildDeterministicMemoryDrafts,
  buildIndexTextHash,
  buildMergedMemoryInput,
  findAutoMergeCandidate,
  MemoryCurationPipeline,
  type MemoryMergeCandidate,
  mergeMemoryContent,
  mergeMemorySummary,
  normalizeMemoryCurationInput,
} from '@velaros/memory'

test('shared indexing helper produces stable sha1 hashes', () => {
  assert.equal(buildIndexTextHash('same input'), buildIndexTextHash('same input'))
  assert.notEqual(buildIndexTextHash('same input'), buildIndexTextHash('different input'))
})

test('deterministic memory curation redacts obvious secrets', () => {
  const input = normalizeMemoryCurationInput({
    kind: MemoryKinds.FACT,
    title: '部署环境记录',
    content:
      '部署时发现 API_KEY=sk-1234567890abcdefghijklmnop，password: super-secret-value，需要改为环境变量。',
  })

  const drafts = buildDeterministicMemoryDrafts(input, true)

  assert.equal(drafts.length, 1)
  assert.doesNotMatch(drafts[0]?.content ?? '', /sk-1234567890/)
  assert.doesNotMatch(drafts[0]?.content ?? '', /super-secret-value/)
  assert.match(drafts[0]?.content ?? '', /\[redacted/)
})

test('deterministic memory curation splits long input into bounded drafts', () => {
  const input = normalizeMemoryCurationInput({
    kind: MemoryKinds.FACT,
    title: '大型项目记忆',
    content: Array.from({ length: 24 }, (_value, index) =>
      `## 主题 ${index + 1}\n这是一段需要保留但应该拆分边界的项目记忆内容。`.repeat(6)
    ).join('\n\n'),
  })

  const drafts = buildDeterministicMemoryDrafts(input, true)

  assert.ok(drafts.length > 1)
  drafts.forEach((draft) => {
    assert.ok(draft.content.length <= 1_900)
    assert.equal(typeof draft.metadata.boundary, 'string')
  })
})

function createMergeCandidate(
  overrides: Partial<MemoryMergeCandidate> = {}
): MemoryMergeCandidate {
  return {
    id: 'memory-1',
    kind: MemoryKinds.PREFERENCE,
    title: '用户编辑器偏好',
    summary: '用户偏好使用 Cursor。',
    content: '用户偏好使用 Cursor 作为默认编辑器。',
    source: 'chat',
    tags: ['preference'],
    metadata: { sourceSessionId: 'original-session' },
    score: 1,
    matchType: 'text' as any,
    snippet: '用户偏好使用 Cursor。',
    indexStatus: 'ready',
    indexError: '',
    chunkCount: 1,
    indexTextHash: '',
    embeddingProvider: '',
    embeddingModel: '',
    archived: false,
    createdAt: 1,
    updatedAt: 1,
    lastAccessedAt: 1,
    ...overrides,
  }
}

test('merge policy selects exact title auto-merge candidates', () => {
  const decision = findAutoMergeCandidate(
    {
      kind: MemoryKinds.PREFERENCE,
      title: '用户编辑器偏好',
      content: '用户偏好使用 Cursor，并希望相关说明简洁。',
      tags: ['preference', 'editor'],
    },
    [createMergeCandidate()]
  )

  assert.equal(decision?.existing.id, 'memory-1')
  assert.equal(decision?.reason, 'title-exact')
  assert.equal(decision?.confidence, 1)
})

test('merge policy preserves source session while recording merge metadata', () => {
  const merged = buildMergedMemoryInput(
    {
      kind: MemoryKinds.PREFERENCE,
      title: '用户编辑器偏好',
      summary: '用户偏好 Cursor，并希望相关说明简洁。',
      content: '补充：回复设置相关问题时保持说明简洁。',
      tags: ['editor'],
      metadata: { lastMergeReason: 'title-exact' },
    },
    createMergeCandidate(),
    {
      reason: 'title-exact',
      confidence: 1,
    },
    {
      now: () => 123,
    }
  )

  assert.equal(merged.id, 'memory-1')
  assert.equal(merged.metadata?.sourceSessionId, 'original-session')
  assert.equal(merged.metadata?.lastMergeReason, 'title-exact')
  assert.equal(merged.metadata?.lastMergedAt, 123)
  assert.match(merged.content, /保持说明简洁/)
})

test('merge policy keeps original source session and records latest merge session', () => {
  const merged = buildMergedMemoryInput(
    {
      kind: MemoryKinds.PREFERENCE,
      title: '用户编辑器偏好',
      summary: '用户偏好 Cursor。',
      content: '补充：用户希望编辑器说明直给结论。',
      tags: ['editor'],
      metadata: {
        sessionId: 'latest-session',
        sourceSessionId: 'latest-session',
      },
    },
    createMergeCandidate({
      metadata: { sourceSessionId: 'original-session' },
    }),
    {
      reason: 'explicit-merge-id',
      confidence: 1,
    },
    {
      now: () => 456,
    }
  )

  assert.equal(merged.metadata?.sourceSessionId, 'original-session')
  assert.equal(merged.metadata?.lastMergedSessionId, 'latest-session')
  assert.equal(merged.metadata?.lastMergedAt, 456)
})

test('merge policy exposes summary and content merge helpers', () => {
  assert.equal(mergeMemorySummary('旧摘要', '新摘要'), '新摘要')
  assert.match(
    mergeMemoryContent('用户喜欢简洁回答。', '用户希望先给结论。'),
    /补充更新/
  )
})

test('memory curation pipeline accepts structured model draft objects', async () => {
  const savedInputs: MemoryUpsertInput[] = []
  const pipeline = new MemoryCurationPipeline(
    {
      searchMemories: async () => [],
      upsertMemory: async (input: MemoryUpsertInput) => {
        savedInputs.push(input)
        return createMemoryRecord(input)
      },
    } as any,
    {
      modelAdapter: async () =>
        ({
          memories: [
            {
              kind: 'fact',
              memoryCategory: 'procedural',
              memorySubtype: 'procedure',
              title: '结构化整理输出',
              summary: '模型 adapter 可以直接返回结构化对象。',
              content: 'Pipeline 应直接消费结构化 memories 对象，不再依赖文本 JSON 解析。',
              tags: ['memory', 'structured'],
              confidence: 0.91,
              sensitivity: 'internal',
              metadataPatch: {
                mergeKey: 'project:/repo/app:structured-curation',
              },
            },
          ],
        }) as any,
      now: () => 789,
    }
  )

  await pipeline.upsertCuratedMemory(
    {
      kind: MemoryKinds.FACT,
      title: '原始整理输入',
      content: '原始内容：记忆整理应该支持结构化输出。',
      metadata: { workspaceRoot: '/repo/app' },
    },
    {
      useModelCuration: true,
      curationSource: 'test',
    }
  )

  assert.equal(savedInputs.length, 1)
  assert.equal(savedInputs[0]?.title, '结构化整理输出')
  assert.equal(savedInputs[0]?.metadata?.['memoryTemplateVersion'], 1)
  assert.equal(savedInputs[0]?.metadata?.['memoryCategory'], 'procedural')
  assert.equal(savedInputs[0]?.metadata?.['memorySubtype'], 'procedure')
  assert.equal(savedInputs[0]?.metadata?.['confidence'], 0.91)
  assert.equal(savedInputs[0]?.metadata?.['mergeKey'], 'project:/repo/app:structured-curation')
})

test('memory curation pipeline can defer automatic merge searches', async () => {
  const savedInputs: MemoryUpsertInput[] = []
  let searchCalls = 0
  const pipeline = new MemoryCurationPipeline(
    {
      searchMemories: async () => {
        searchCalls += 1
        return [createMergeCandidate()]
      },
      upsertMemory: async (input: MemoryUpsertInput) => {
        savedInputs.push(input)
        return createMemoryRecord(input)
      },
    } as any,
    {
      now: () => 123,
    }
  )

  await pipeline.upsertCuratedMemory(
    {
      kind: MemoryKinds.PREFERENCE,
      title: '用户编辑器偏好',
      content: '用户偏好使用 Cursor，并希望相关说明简洁。',
      tags: ['preference', 'editor'],
    },
    {
      autoMerge: false,
      useModelCuration: false,
      curationSource: 'test',
    }
  )

  assert.equal(searchCalls, 0)
  assert.equal(savedInputs.length, 1)
  assert.equal(savedInputs[0]?.id, undefined)
})

function createMemoryRecord(
  input: MemoryUpsertInput,
  id = input.id ?? 'memory-id'
): MemoryRecord {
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

test('memory curation pipeline writes split fallback drafts with curation metadata', async () => {
  const savedInputs: MemoryUpsertInput[] = []
  const pipeline = new MemoryCurationPipeline(
    {
      searchMemories: async () => [],
      upsertMemory: async (input: MemoryUpsertInput) => {
        savedInputs.push(input)
        return createMemoryRecord(input, `memory-${savedInputs.length}`)
      },
    } as any,
    {
      createId: () => 'split-group-id',
      now: () => 123,
    }
  )

  const result = await pipeline.upsertCuratedMemory(
    {
      kind: MemoryKinds.FACT,
      title: '大型项目记忆',
      content: Array.from({ length: 24 }, (_value, index) =>
        `## 主题 ${index + 1}\n这是一段需要保留但应该拆分边界的项目记忆内容。`.repeat(6)
      ).join('\n\n'),
      metadata: { workspaceRoot: '/repo/app' },
    },
    {
      useModelCuration: false,
      curationSource: 'test',
    }
  )

  assert.ok(result.records.length > 1)
  assert.equal(savedInputs[0]?.metadata?.curationGroupId, 'split-group-id')
  assert.equal(savedInputs[0]?.metadata?.curatedAt, 123)
  assert.equal(savedInputs[0]?.metadata?.workspaceRoot, '/repo/app')
})
