import assert from 'node:assert/strict'
import test from 'node:test'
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
    upsertMemory: async (input: MemoryUpsertInput) => {
      captured.input = input
      return createMemoryRecord(input)
    },
  }
  const service = new MemoryService(
    memoryDomainService as never,
    {} as never,
    {
      getChatConfig: () => ({
        provider: 'openai',
        model: 'gpt-4o-mini',
        apiKey: '',
        baseURL: '',
      }),
      getSystemConfig: () => ({
        providerRuntimeConfigs: [],
        openRouter: {
          useFreeModelsForDebug: false,
          allowedModels: [],
        },
      }),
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
