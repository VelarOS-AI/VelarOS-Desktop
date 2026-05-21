import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { Embeddings } from '@velaros/memory-knowledge'

import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  EmbeddingProviderTarget,
} from '@shared/types'

import '../../../shared/extensions'

const providerRuntimeConfigs: AgentProviderRuntimeConfig[] = [
  {
    provider: 'openai',
    enabled: true,
    apiKey: 'eyJinvalid-jwt',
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
}): Embeddings {
  return new Embeddings(
    {} as never,
    {
      getEmbeddingChatProvider: () => input.sessionProvider ?? null,
      get store() {
        return {
          system: {
            memoryEmbedding: {
              provider: input.embeddingProvider,
              model: '',
            },
            providerRuntimeConfigs,
          },
          chat: {
            provider: input.chatProvider,
          },
        }
      },
    },
    {} as never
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
