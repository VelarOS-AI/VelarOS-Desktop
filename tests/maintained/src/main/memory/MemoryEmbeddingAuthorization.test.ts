import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ConfigStoreApi } from '@main/platform/application/state/ConfigStore'
import { resolveMemoryEmbeddingRuntime } from '@mods/memory/main/embedding'
import type { ChatProviderId, ModelProviderCollectionApi } from '@velaros-ai/model'

function createRuntime(provider: ChatProviderId, managedAvailable?: boolean) {
  const runtimeConfig = {
    provider,
    apiKey: provider === 'velaros' ? '' : 'test-key',
    baseURL:
      provider === 'velaros' ? 'https://cloud.velaros.ai/v1/model' : 'https://example.test/v1',
  }
  const configStore = {
    store: {
      chat: { provider },
      system: {
        memoryEmbedding: { provider, model: `${provider}/embedding` },
        providerRuntimeConfigs: [runtimeConfig],
      },
    },
  } as unknown as ConfigStoreApi
  const providerCollection = {
    findRuntimeConfig: () => runtimeConfig,
    isRuntimeConfigured: () => true,
    requireOperationalManifest: () => ({ label: provider }),
  } as unknown as ModelProviderCollectionApi

  return resolveMemoryEmbeddingRuntime(configStore, providerCollection, {
    isManagedModelAvailable: () => managedAvailable === true,
  })
}

describe('knowledge embedding authorization', () => {
  test('treats an unauthorized Velar vector runtime as unconfigured', () => {
    assert.equal(createRuntime('velaros').configured, false)
    assert.equal(createRuntime('velaros', true).configured, true)
  })

  test('keeps user-configured vector providers independent from Velar access', () => {
    assert.equal(createRuntime('openai').configured, true)
  })

  test('never treats Velar Dev as an embedding provider', () => {
    assert.equal(createRuntime('velar-dev', true).configured, false)
  })
})
