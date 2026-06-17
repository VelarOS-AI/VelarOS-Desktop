/**
 * @test-meta
 * title: 嵌入运行时
 * summary: 领域 · 记忆：验证嵌入运行时的核心行为与回归场景。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  EmbeddingProviderTarget,
} from '@velaros/core/types'
import { Embeddings } from '@velaros/memory'

const providerRuntimeConfigs: AgentProviderRuntimeConfig[] = [
  {
    provider: 'openai',
    enabled: true,
    apiKey: 'sk-test-openai',
    baseURL: 'https://api.openai.com/v1',
    defaultModel: '',
  },
  {
    provider: 'airjelly',
    enabled: true,
    apiKey: 'airjelly-dev',
    baseURL: 'https://airjelly-server-production.up.railway.app',
    defaultModel: '',
  },
]

function createEmbeddingService(input: {
  embeddingProvider: EmbeddingProviderTarget
  chatProvider: ChatProviderId
  sessionProvider?: Nullable<ChatProviderId>
  manualEmbeddingAllowed?: boolean
  answerEmbeddingAllowed?: boolean
  providerRuntimeConfigs?: AgentProviderRuntimeConfig[]
  onBuildEmbeddingRequest?: () => void
}): Embeddings {
  return new Embeddings(
    {
      buildEmbeddingRequest: (_runtime: unknown, texts: string[]) => ({
        url: 'https://embedding.local',
        headers: {},
        execute: async () => {
          input.onBuildEmbeddingRequest?.()
          return {
            data: texts.map((_text) => ({ embedding: [1, 2, 3] })),
          }
        },
      }),
      parseEmbeddingResponse: (payload: unknown) => payload,
    } as any,
    {
      getEmbeddingChatProvider: () => input.sessionProvider ?? null,
      isManualEmbeddingAllowed: () => input.manualEmbeddingAllowed === true,
      isAnswerEmbeddingAllowed: () => input.answerEmbeddingAllowed === true,
      get store() {
        return {
          system: {
            memoryEmbedding: {
              provider: input.embeddingProvider,
              model: '',
            },
            providerRuntimeConfigs: input.providerRuntimeConfigs ?? providerRuntimeConfigs,
          },
          chat: {
            provider: input.chatProvider,
          },
        }
      },
    },
    {} as any
  )
}

test('embedding auto follows the current session provider when one is active', () => {
  const service = createEmbeddingService({
    embeddingProvider: 'auto',
    chatProvider: 'openrouter',
    sessionProvider: 'airjelly',
  })

  assert.deepEqual(service.getRuntimeSelection(), {
    provider: 'airjelly',
    model: '',
  })
})

test('embedding auto follows the chat provider when no session is active', () => {
  const service = createEmbeddingService({
    embeddingProvider: 'auto',
    chatProvider: 'openrouter',
  })

  assert.deepEqual(service.getRuntimeSelection(), {
    provider: 'openrouter',
    model: 'text-embedding-3-small',
  })
})

test('legacy chat-config embedding target follows chat like auto', () => {
  const service = createEmbeddingService({
    embeddingProvider: 'chat-config',
    chatProvider: 'openrouter',
    sessionProvider: 'airjelly',
  })

  assert.deepEqual(service.getRuntimeSelection(), {
    provider: 'airjelly',
    model: '',
  })
})

test('fixed embedding provider is not overridden by the current session provider', () => {
  const service = createEmbeddingService({
    embeddingProvider: 'openai',
    chatProvider: 'openrouter',
    sessionProvider: 'airjelly',
  })

  assert.deepEqual(service.getRuntimeSelection(), {
    provider: 'openai',
    model: 'text-embedding-3-small',
  })
})

test('embedding generation is blocked outside allowed embedding contexts', async () => {
  const service = createEmbeddingService({
    embeddingProvider: 'openai',
    chatProvider: 'openrouter',
  })

  await assert.rejects(() => service.embedTexts(['hello']), /用户动作或回答生成链路/)
})

test('embedding generation is allowed for manual user actions', async () => {
  const service = createEmbeddingService({
    embeddingProvider: 'openai',
    chatProvider: 'openrouter',
    manualEmbeddingAllowed: true,
  })

  assert.deepEqual(await service.embedTexts(['hello']), [[1, 2, 3]])
})

test('embedding generation is allowed for answer-derived work', async () => {
  const service = createEmbeddingService({
    embeddingProvider: 'openai',
    chatProvider: 'openrouter',
    answerEmbeddingAllowed: true,
  })

  assert.deepEqual(await service.embedTexts(['hello']), [[1, 2, 3]])
})

test('embedding generation rejects a disabled fixed provider before building a request', async () => {
  let buildCalls = 0
  const service = createEmbeddingService({
    embeddingProvider: 'openai',
    chatProvider: 'openrouter',
    manualEmbeddingAllowed: true,
    providerRuntimeConfigs: [
      {
        provider: 'openai',
        enabled: false,
        apiKey: 'disabled-openai-key',
        baseURL: 'https://api.openai.com/v1',
        defaultModel: '',
      },
    ],
    onBuildEmbeddingRequest: () => {
      buildCalls += 1
    },
  })

  await assert.rejects(() => service.embedTexts(['hello']), /运行配置不可用/)
  assert.equal(buildCalls, 0)
})

test('embedding generation rejects JWT credentials for the official OpenAI endpoint before building a request', async () => {
  let buildCalls = 0
  const service = createEmbeddingService({
    embeddingProvider: 'openai',
    chatProvider: 'openrouter',
    manualEmbeddingAllowed: true,
    providerRuntimeConfigs: [
      {
        provider: 'openai',
        enabled: true,
        apiKey: 'eyJinvalid-jwt',
        baseURL: 'https://api.openai.com/v1',
        defaultModel: '',
      },
    ],
    onBuildEmbeddingRequest: () => {
      buildCalls += 1
    },
  })

  await assert.rejects(() => service.embedTexts(['hello']), /OpenAI.*JWT|JWT.*OpenAI/)
  assert.equal(buildCalls, 0)
})

test('embedding generation rejects Custom Adapter without source before building a request', async () => {
  let buildCalls = 0
  const service = createEmbeddingService({
    embeddingProvider: 'custom',
    chatProvider: 'openrouter',
    manualEmbeddingAllowed: true,
    providerRuntimeConfigs: [
      {
        provider: 'custom',
        enabled: true,
        apiKey: 'custom-key',
        baseURL: '',
        defaultModel: 'custom-embedding',
        adapter: {
          kind: 'js',
          providerId: 'custom',
          filename: 'custom-adapter.js',
          source: '',
        },
      },
    ],
    onBuildEmbeddingRequest: () => {
      buildCalls += 1
    },
  })

  await assert.rejects(() => service.embedTexts(['hello']), /运行配置不可用/)
  assert.equal(buildCalls, 0)
})
