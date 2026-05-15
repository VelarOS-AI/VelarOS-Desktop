import assert from 'node:assert/strict'

import type { LanguageModelV3StreamPart } from '@ai-sdk/provider'
import { MockLanguageModelV3, simulateReadableStream } from 'ai/test'
import { test } from 'bun:test'

import { MemoryKinds } from '@shared/constants/storage'
import type { MemoryRecord, MemorySearchResult, MemoryUpsertInput } from '@shared/types'

import { MemoryCurationService } from '../../../main/memory/Curation'

import '../../../shared/extensions'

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
  const longContent = Array.from({ length: 24 }, (_, index) =>
    `## 主题 ${index + 1}\n这是一段需要保留但应该拆分边界的项目记忆内容。`.repeat(6)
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
  assert.equal(savedInputs[0]?.metadata?.['memoryTemplateVersion'], 1)
  assert.equal(savedInputs[0]?.metadata?.['sensitivity'], 'secret_candidate')
})

test('upsertCuratedMemory persists model template metadata', async () => {
  const curatedJson = JSON.stringify({
    memories: [
      {
        kind: 'project',
        memoryCategory: 'procedural',
        memorySubtype: 'procedure',
        title: '项目验证流程',
        summary: '项目变更后需要先跑类型检查。',
        content:
          '- 结论：项目变更后先运行类型检查。\n- 使用场景：提交代码前。\n- 边界：纯文档修改可跳过。',
        tags: ['workflow', 'verification'],
        confidence: 0.93,
        sensitivity: 'internal',
        metadataPatch: {
          workspaceRoot: '/repo/app',
          evidence: [
            {
              type: 'manual-input',
              path: 'README.md',
              content: 'raw source should be dropped',
            },
          ],
          reviewAfter: '2030-01-01T00:00:00.000Z',
          mergeKey: 'project:/repo/app:verification-workflow',
        },
      },
    ],
  })
  const streamChunks: LanguageModelV3StreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 'text-1' },
    { type: 'text-delta', id: 'text-1', delta: curatedJson },
    { type: 'text-end', id: 'text-1' },
    {
      type: 'finish',
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
    },
  ]
  const model = new MockLanguageModelV3({
    doGenerate: async () => {
      throw new Error('non-streaming generation should not be used')
    },
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: streamChunks,
        initialDelayInMs: null,
        chunkDelayInMs: null,
      }),
    }),
  })
  const savedInputs: MemoryUpsertInput[] = []
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      savedInputs.push(input)
      return createMemoryRecord(input)
    },
  }
  const service = new MemoryCurationService(
    memoryDomainService as never,
    {
      get chatConfig() {
        return {
          provider: 'openai',
          model: 'gpt-4o-mini',
          apiKey: '',
          baseURL: '',
        }
      },
      get systemConfig() {
        return {
          providerRuntimeConfigs: [],
          openRouter: {
            useFreeModelsForDebug: false,
            allowedModels: [],
          },
        }
      },
    } as never
  )

  ;(service as unknown as { modelResolver: { resolve: () => Promise<unknown> } }).modelResolver = {
    resolve: async () => ({
      provider: () => model,
      providerId: 'openai',
      model: 'mock-model',
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  }

  await service.upsertCuratedMemory(
    {
      kind: MemoryKinds.PROJECT,
      title: '原始验证流程',
      content: '原始内容：变更后运行类型检查。',
      metadata: { workspaceRoot: '/repo/app' },
    },
    { useModelCuration: true, curationSource: 'test' }
  )

  assert.equal(savedInputs.length, 1)
  assert.equal(savedInputs[0]?.metadata?.['memoryTemplateVersion'], 1)
  assert.equal(savedInputs[0]?.metadata?.['memoryCategory'], 'procedural')
  assert.equal(savedInputs[0]?.metadata?.['memorySubtype'], 'procedure')
  assert.equal(savedInputs[0]?.metadata?.['confidence'], 0.93)
  assert.equal(savedInputs[0]?.metadata?.['sensitivity'], 'internal')
  assert.equal(savedInputs[0]?.metadata?.['reviewAfter'], 1893456000000)
  assert.equal(savedInputs[0]?.metadata?.['mergeKey'], 'project:/repo/app:verification-workflow')
  assert.deepEqual(savedInputs[0]?.metadata?.['evidence'], [
    {
      type: 'manual-input',
      path: 'README.md',
    },
  ])
})

test('upsertCuratedMemory ignores invalid model kind values and falls back to input kind', async () => {
  const curatedJson = JSON.stringify({
    memories: [
      {
        kind: 'knowledge',
        title: '项目 API 约定',
        summary: '对外接口统一使用 REST。',
        content: '所有公开 HTTP 接口使用 JSON 与统一错误码。',
        tags: ['api', 'rest'],
      },
    ],
  })
  const streamChunks: LanguageModelV3StreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 'text-1' },
    { type: 'text-delta', id: 'text-1', delta: curatedJson },
    { type: 'text-end', id: 'text-1' },
    {
      type: 'finish',
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
    },
  ]
  const model = new MockLanguageModelV3({
    doGenerate: async () => {
      throw new Error('non-streaming generation should not be used')
    },
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: streamChunks,
        initialDelayInMs: null,
        chunkDelayInMs: null,
      }),
    }),
  })

  const savedInputs: MemoryUpsertInput[] = []
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      savedInputs.push(input)
      return createMemoryRecord(input)
    },
  }
  const service = new MemoryCurationService(
    memoryDomainService as never,
    {
      get chatConfig() {
        return {
          provider: 'openai',
          model: 'gpt-4o-mini',
          apiKey: '',
          baseURL: '',
        }
      },
      get systemConfig() {
        return {
          providerRuntimeConfigs: [],
          openRouter: {
            useFreeModelsForDebug: false,
            allowedModels: [],
          },
        }
      },
    } as never
  )

  ;(service as unknown as { modelResolver: { resolve: () => Promise<unknown> } }).modelResolver = {
    resolve: async () => ({
      provider: () => model,
      providerId: 'openai',
      model: 'mock-model',
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  }

  await service.upsertCuratedMemory(
    {
      kind: MemoryKinds.PROJECT,
      title: '占位',
      content: '原始内容：项目对外 API 使用 REST 与 JSON。',
      metadata: { workspaceRoot: '/repo/app' },
    },
    { useModelCuration: true, curationSource: 'test' }
  )

  assert.equal(savedInputs.length, 1)
  assert.equal(savedInputs[0]?.kind, MemoryKinds.PROJECT)
})
