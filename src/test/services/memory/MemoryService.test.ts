import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { MockLanguageModelV3, simulateReadableStream } from 'ai/test'
import type { LanguageModelV3StreamPart } from '@ai-sdk/provider'
import '../../../shared/extensions'
import { MemoryKinds } from '@shared/constants/storage'
import type { MemoryRecord, MemoryUpsertInput } from '@shared/types'
import { MemoryService } from '../../../main/services/memory/MemoryService'

function createMemoryRecord(input: MemoryUpsertInput): MemoryRecord {
  const now = Date.now()

  return {
    id: 'memory-from-chat-qa',
    kind: input.kind,
    title: input.title,
    summary: input.summary ?? '',
    content: input.content,
    source: input.source ?? '',
    tags: input.tags ?? [],
    metadata: input.metadata ?? {},
    indexStatus: 'partial',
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

test('createMemoryFromChatQa saves fallback memory when summary generation fails', async () => {
  const captured: { input?: MemoryUpsertInput } = {}
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      captured.input = input
      return createMemoryRecord(input)
    },
  }
  const service = new MemoryService(
    memoryDomainService as never,
    {} as never,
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

  ;(service as unknown as { modelResolver: { resolve: () => Promise<never> } }).modelResolver = {
    resolve: async () => {
      throw { error: 'Invalid JSON response' }
    },
  }

  const result = await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    question: '如何修复保存记忆按钮？',
    answer: '应该在模型生成失败时使用本地摘要继续保存。这样按钮不会因为供应商返回异常而失败。',
  })

  assert.ok(captured.input)
  const input = captured.input

  assert.ok(result.memory)
  assert.equal(result.memory.id, 'memory-from-chat-qa')
  assert.equal(input.kind, MemoryKinds.KNOWLEDGE)
  assert.equal(input.title, '问答：如何修复保存记忆按钮？')
  assert.equal(
    input.summary,
    '应该在模型生成失败时使用本地摘要继续保存。这样按钮不会因为供应商返回异常而失败。'
  )
  assert.match(input.content, /问题：如何修复保存记忆按钮？/)
  assert.match(input.content, /回答摘要：应该在模型生成失败时使用本地摘要继续保存。/)
  assert.equal(input.metadata?.['sourceKind'], 'chat-qa-summary')
  assert.equal(input.metadata?.['sessionId'], 'session-1')
})

test('createMemoryFromChatQa generates memory draft through streaming model output', async () => {
  const captured: { input?: MemoryUpsertInput } = {}
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      captured.input = input
      return createMemoryRecord(input)
    },
  }
  const streamedJson = JSON.stringify({
    title: '流式保存记忆',
    summary: '保存记忆摘要生成应使用流式模型调用。',
    content: '切到 streamText 后，网关返回 SSE 时仍能拼出 JSON 并保存记忆。',
    tags: ['memory', 'streaming'],
  })
  const streamChunks: LanguageModelV3StreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 'text-1' },
    { type: 'text-delta', id: 'text-1', delta: streamedJson.slice(0, 24) },
    { type: 'text-delta', id: 'text-1', delta: streamedJson.slice(24) },
    { type: 'text-end', id: 'text-1' },
    {
      type: 'finish',
      finishReason: {
        unified: 'stop',
        raw: 'stop',
      },
      usage: {
        inputTokens: {
          total: 1,
          noCache: 1,
          cacheRead: 0,
          cacheWrite: 0,
        },
        outputTokens: {
          total: 1,
          text: 1,
          reasoning: 0,
        },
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
  const service = new MemoryService(
    memoryDomainService as never,
    {} as never,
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

  await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    question: '保存记忆摘要生成是否应该流式？',
    answer: '应该切到流式传输，避免非流式 JSON 响应解析兼容问题。',
  })

  assert.equal(model.doGenerateCalls.length, 0)
  assert.equal(model.doStreamCalls.length, 1)
  assert.ok(captured.input)
  assert.equal(captured.input.title, '流式保存记忆')
  assert.equal(captured.input.summary, '保存记忆摘要生成应使用流式模型调用。')
  assert.equal(
    captured.input.content,
    '切到 streamText 后，网关返回 SSE 时仍能拼出 JSON 并保存记忆。'
  )
  assert.deepEqual(captured.input.tags, ['chat', 'qa', 'chat-qa-summary', 'memory', 'streaming'])
})

test('createMemoryFromChatQa skips automatic memory when the model rejects the turn', async () => {
  let upsertCalled = false
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      upsertCalled = true
      return createMemoryRecord(input)
    },
  }
  const streamedJson = JSON.stringify({
    shouldRemember: false,
    skipReason: '这只是一次寒暄，没有长期记忆价值。',
    title: '',
    summary: '',
    content: '',
    tags: [],
  })
  const streamChunks: LanguageModelV3StreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 'text-1' },
    { type: 'text-delta', id: 'text-1', delta: streamedJson },
    { type: 'text-end', id: 'text-1' },
    {
      type: 'finish',
      finishReason: {
        unified: 'stop',
        raw: 'stop',
      },
      usage: {
        inputTokens: {
          total: 1,
          noCache: 1,
          cacheRead: 0,
          cacheWrite: 0,
        },
        outputTokens: {
          total: 1,
          text: 1,
          reasoning: 0,
        },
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
  const service = new MemoryService(
    memoryDomainService as never,
    {} as never,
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

  const result = await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    question: '你好',
    answer: '你好，需要我帮你做什么？',
    trigger: 'model',
  })

  assert.equal(upsertCalled, false)
  assert.equal(result.skipped, true)
  assert.equal(result.skipReason, '这只是一次寒暄，没有长期记忆价值。')
})
