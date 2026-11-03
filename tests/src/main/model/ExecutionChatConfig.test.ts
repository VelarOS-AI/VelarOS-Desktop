import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatConfig, SystemConfig } from '@velaros/ipc'

import type {
  ChatProviderId,
  ModelAdapterRegistryApi,
  ProviderScriptManifest,
} from '@velaros-ai/velaros/model'

import { createExecutionChatConfigResolver } from '../../../../src/main/domain/rules/ModelExecutionChatConfig'

import { createTestModelProviderCollection } from './modelProviderFixture'

const FixtureProvider = 'fixture-provider' as ChatProviderId

const ProviderManifest: ProviderScriptManifest = {
  id: FixtureProvider,
  label: 'Fixture Provider',
  description: 'Strict model selection fixture.',
  defaultBaseURL: 'https://example.invalid/v1',
  defaultApiKey: '',
  apiKeyOptional: true,
  baseURLConfigurable: false,
  enabledByDefault: true,
  defaultModel: 'lite',
  models: [
    { id: 'lite', label: 'Lite', contextWindow: 128_000 },
    { id: 'offline', label: 'Offline', contextWindow: 128_000, available: false },
  ],
}

const chatConfig = {
  provider: 'openai',
  model: 'gpt-5',
  apiKey: 'configured',
  baseURL: 'https://api.openai.com/v1',
} as ChatConfig

const systemConfig = {
  providerRuntimeConfigs: [
    {
      provider: FixtureProvider,
      enabled: true,
      apiKey: '',
      baseURL: ProviderManifest.defaultBaseURL,
      defaultModel: ProviderManifest.defaultModel,
      providerScript: ProviderManifest,
    },
  ],
} satisfies Pick<SystemConfig, 'providerRuntimeConfigs'>

function createResolver() {
  const registry = {
    supportsProvider: (provider: ChatProviderId) => provider === ProviderManifest.id,
  } as Pick<ModelAdapterRegistryApi, 'supportsProvider'>
  return createExecutionChatConfigResolver(
    registry,
    createTestModelProviderCollection([ProviderManifest])
  )
}

void test('rejects an unavailable exact model instead of falling back to the provider default', () => {
  const resolve = createResolver()
  assert.throws(
    () =>
      resolve(chatConfig, systemConfig, {
        provider: FixtureProvider,
        model: 'missing-model',
        requireExactModel: true,
      }),
    /\u6307\u5b9a\u6a21\u578b fixture-provider\/missing-model \u4e0d\u53ef\u7528\u3002/u
  )
})

void test('accepts an explicitly configured exact provider and model', () => {
  const resolve = createResolver()
  const result = resolve(chatConfig, systemConfig, {
    provider: FixtureProvider,
    model: 'lite',
    requireExactModel: true,
  })
  assert.equal(result.provider, 'fixture-provider')
  assert.equal(result.model, 'lite')
})

void test('rejects a declared provider-script model that is marked unavailable', () => {
  const resolve = createResolver()
  assert.throws(
    () =>
      resolve(chatConfig, systemConfig, {
        provider: FixtureProvider,
        model: 'offline',
        requireExactModel: true,
      }),
    /\u6307\u5b9a\u6a21\u578b fixture-provider\/offline \u4e0d\u53ef\u7528\u3002/u
  )
})

void test('execution uses the same current service credentials as Settings and the model menu', () => {
  const runtime = {
    provider: 'openai' as const,
    enabled: true,
    apiKey: 'latest-key',
    baseURL: 'https://latest.example/v1',
    defaultModel: 'gpt-5',
  }
  for (const selection of [{}, { provider: 'openai' as const }]) {
    const result = createResolver()(chatConfig, { providerRuntimeConfigs: [runtime] }, selection)
    assert.equal(result.apiKey, runtime.apiKey)
    assert.equal(result.baseURL, runtime.baseURL)
  }
  assert.throws(
    () =>
      createResolver()(
        chatConfig,
        { providerRuntimeConfigs: [{ ...runtime, enabled: false }] },
        {}
      ),
    /disabled/
  )
})

void test('historical selections cannot execute outside the current product provider boundary', () => {
  for (const provider of ['ollama', 'lmstudio', 'airjelly'] as const)
    assert.throws(
      () => createResolver()(chatConfig, systemConfig, { provider: provider as ChatProviderId }),
      /供应商/
    )
})
