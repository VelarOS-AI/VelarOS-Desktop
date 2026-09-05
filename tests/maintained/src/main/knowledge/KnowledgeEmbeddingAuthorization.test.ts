import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ConfigStore } from '@main/config/Store'
import { resolveKnowledgeEmbeddingRuntime } from '@main/knowledge/Runtime'
import type { ChatProviderId, ModelProviderCollection } from '@velaros-ai/model'

function createRuntime(provider: ChatProviderId, managedAvailable?: boolean) {
  const runtimeConfig = {
    provider,
    apiKey: provider === 'velar' ? '' : 'test-key',
    baseURL: provider === 'velar' ? 'https://cloud.velaros.ai/v1/model' : 'https://example.test/v1',
  }
  const configStore = {
    store: {
      chat: { provider },
      system: {
        knowledgeEmbedding: { provider, model: `${provider}/embedding` },
        providerRuntimeConfigs: [runtimeConfig],
      },
    },
  } as unknown as ConfigStore
  const providerCollection = {
    findRuntimeConfig: () => runtimeConfig,
    isRuntimeConfigured: () => true,
    requireOperationalManifest: () => ({ label: provider }),
  } as unknown as ModelProviderCollection

  return resolveKnowledgeEmbeddingRuntime(configStore, providerCollection, {
    isManagedModelAvailable: () => managedAvailable === true,
  })
}

describe('knowledge embedding authorization', () => {
  test('treats an unauthorized Velar vector runtime as unconfigured', () => {
    assert.equal(createRuntime('velar').configured, false)
    assert.equal(createRuntime('velar', true).configured, true)
  })

  test('keeps user-configured vector providers independent from Velar access', () => {
    assert.equal(createRuntime('openai').configured, true)
  })

  test('never treats Velar Dev as an embedding provider', () => {
    assert.equal(createRuntime('velar-dev', true).configured, false)
  })
})
