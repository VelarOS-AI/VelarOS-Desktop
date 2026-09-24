import assert from 'node:assert/strict'
import { test } from 'node:test'

import type {
  ChatProviderId,
  ModelAdapterRegistryApi,
  ProviderScriptManifest,
} from '@velaros-ai/model'

import type { ChatConfig, SystemConfig } from '@velaros/ipc'

import { createExecutionChatConfigResolver } from '../../../../../src/main/platform/domain/rules/ModelExecutionChatConfig'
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
