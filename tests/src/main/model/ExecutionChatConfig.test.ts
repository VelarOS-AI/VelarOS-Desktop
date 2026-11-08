import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatConfig, SystemConfig } from '@velaros/ipc'

import type { ChatProviderId, ProviderScriptManifest } from '@velaros-ai/velaros/model'
import { createModelRuntimeComposition } from '@velaros-ai/velaros/model'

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

const chatConfig: ChatConfig = {
  provider: 'openai',
  model: 'gpt-5',
}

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
  return createExecutionChatConfigResolver(createTestModelProviderCollection([ProviderManifest]))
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

void test('execution resolves current system credentials and rejects disabled providers through Platform', async () => {
  const requests: Array<{ url: string; authorization: Nullable<string> }> = []
  const composition = createModelRuntimeComposition({
    environment: {},
    providerScripts: { configPaths: [] },
    providerCatalog: {
      fetch: async (input, init) => {
        requests.push({
          url: String(input),
          authorization: new Headers(init?.headers).get('authorization'),
        })
        return Response.json({ data: [{ id: 'fixture-model', context_length: 64000 }] })
      },
    },
  })
  const select = createExecutionChatConfigResolver(composition.providerCollection)
  const current: ChatConfig = { provider: 'openai-compatible-gateway', model: 'fixture-model' }
  const runtime = {
    provider: current.provider,
    enabled: true,
    apiKey: 'latest-key',
    baseURL: 'https://latest.example/v1',
    defaultModel: current.model,
  }
  const context = {
    providerRuntimeConfigs: [runtime],
    openRouter: { useFreeModelsForDebug: false },
  }
  for (const selection of [
    {},
    { provider: current.provider },
    { provider: current.provider, model: current.model, requireExactModel: true },
  ]) {
    const result = select(current, context, selection)
    assert.deepEqual(result, current)
    const resolved = await composition.agentModelResolver.resolve(result, context)
    assert.equal(resolved.providerId, current.provider)
    assert.equal(resolved.model, current.model)
  }
  assert.deepEqual(requests, [
    { url: 'https://latest.example/v1/models', authorization: 'Bearer latest-key' },
  ])
  for (const startingChat of [current, chatConfig]) {
    const disabled = { ...context, providerRuntimeConfigs: [{ ...runtime, enabled: false }] }
    const selected = select(startingChat, disabled, {
      provider: current.provider,
      model: current.model,
    })
    await assert.rejects(composition.agentModelResolver.resolve(selected, disabled), /不可用/)
  }
})

void test('provider switching uses its saved model preference while explicit models remain exact', () => {
  const resolve = createResolver()
  assert.deepEqual(resolve(chatConfig, systemConfig, { provider: FixtureProvider }), {
    provider: FixtureProvider,
    model: 'lite',
  })
  assert.deepEqual(
    resolve(chatConfig, systemConfig, { provider: FixtureProvider, model: ' requested ' }),
    {
      provider: FixtureProvider,
      model: 'requested',
    }
  )
  for (const selection of [
    { requireExactModel: true },
    { provider: FixtureProvider, requireExactModel: true },
  ])
    assert.throws(() => resolve(chatConfig, systemConfig, selection), /同时指定/)
})

void test('historical selections cannot execute outside the current product provider boundary', () => {
  for (const provider of ['ollama', 'lmstudio', 'airjelly'] as const)
    assert.throws(
      () => createResolver()(chatConfig, systemConfig, { provider: provider as ChatProviderId }),
      /供应商/
    )
})

void test('an unsupported or missing provider stays selected but cannot reach a model resolver', (t) => {
  const providers = createTestModelProviderCollection()
  const presets = providers.listPresets()
  t.mock.method(providers, 'listPresets', () => [
    ...presets,
    { ...presets[0]!, id: FixtureProvider, adapterKind: 'custom-js' as const },
  ])
  t.after(() => t.mock.restoreAll())
  const select = createExecutionChatConfigResolver(providers)
  for (const provider of [FixtureProvider, 'missing-provider' as ChatProviderId]) {
    const invalid = { provider, model: 'chosen-model' }
    assert.throws(() => select(invalid, systemConfig, {}), { code: 'VALIDATION' })
    assert.deepEqual(select(invalid, systemConfig, chatConfig), chatConfig)
  }
})
