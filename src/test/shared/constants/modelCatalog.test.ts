import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../shared/extensions'
import {
  AirJellyGatewayBaseURL,
  createDefaultProviderRuntimeConfigs,
  DefaultChatConfig,
  resolveChatBaseURL,
} from '../../../shared/constants/chat'
import {
  AirJellyAutoModelId,
  DefaultProviderModels,
  getResolvedProviderModel,
  getSharedProviderSuggestedModels,
  getVisibleProviderModels,
  OpenRouterFreeModelId,
  resolveModelContextWindow,
  resolveProviderModelSelection,
} from '../../../shared/constants/modelCatalog'

test('model catalog hides OpenAI-only model aliases outside the OpenAI provider', () => {
  const models = ['deepseek/deepseek-v3.2', 'gpt-4o-mini', 'openai/gpt-4o-mini']

  assert.deepEqual(getVisibleProviderModels('openrouter', models), ['deepseek/deepseek-v3.2'])
  assert.deepEqual(getVisibleProviderModels('openai', models), models)
})

test('model catalog keeps provider defaults inside visible suggestions', () => {
  assert.ok(
    getSharedProviderSuggestedModels('openrouter').includes(DefaultProviderModels.openrouter)
  )
  assert.ok(getSharedProviderSuggestedModels('openai').includes(DefaultProviderModels.openai))
  assert.ok(getSharedProviderSuggestedModels('airjelly').includes(DefaultProviderModels.airjelly))
})

test('AirJelly exposes automatic model selection backed by the Gateway', () => {
  assert.equal(DefaultProviderModels.airjelly, AirJellyAutoModelId)
  assert.deepEqual(getSharedProviderSuggestedModels('airjelly'), [AirJellyAutoModelId])
})

test('default chat config selects AirJelly automatic model', () => {
  const airJellyRuntimeConfig = createDefaultProviderRuntimeConfigs().find(
    (config) => config.provider === 'airjelly'
  )

  assert.equal(DefaultChatConfig.provider, 'airjelly')
  assert.equal(DefaultChatConfig.model, AirJellyAutoModelId)
  assert.equal(airJellyRuntimeConfig?.enabled, true)
  assert.equal(airJellyRuntimeConfig?.defaultModel, AirJellyAutoModelId)
})

test('AirJelly legacy local bridge base URL resolves to the online Gateway', () => {
  assert.equal(
    resolveChatBaseURL({
      provider: 'airjelly',
      baseURL: 'http://127.0.0.1:39391/v1',
    }),
    AirJellyGatewayBaseURL
  )
})

test('resolveProviderModelSelection preserves valid selections and falls back from unknown ones', () => {
  assert.deepEqual(resolveProviderModelSelection('openrouter', 'deepseek/deepseek-v3.2'), {
    model: 'deepseek/deepseek-v3.2',
    didFallback: false,
  })

  assert.deepEqual(resolveProviderModelSelection('openrouter', 'gpt-4o-mini'), {
    model: DefaultProviderModels.openrouter,
    didFallback: true,
  })
  assert.equal(
    getResolvedProviderModel('openrouter', 'gpt-4o-mini'),
    DefaultProviderModels.openrouter
  )

  assert.deepEqual(resolveProviderModelSelection('openrouter', OpenRouterFreeModelId), {
    model: OpenRouterFreeModelId,
    didFallback: false,
  })
})

test('resolveModelContextWindow handles exact, provider-prefixed, and version-suffixed models', () => {
  assert.equal(resolveModelContextWindow('gpt-5.5'), 200_000)
  assert.equal(resolveModelContextWindow('openai/gpt-5.5:latest'), 1_050_000)
  assert.equal(resolveModelContextWindow('unknown-model'), 128_000)
})
