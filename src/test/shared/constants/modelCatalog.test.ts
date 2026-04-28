import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../shared/extensions'
import {
  DefaultProviderModels,
  getResolvedProviderModel,
  getSharedProviderSuggestedModels,
  getVisibleProviderModels,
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

test('OpenRouter and AirJelly share the same OpenRouter-compatible model menu', () => {
  assert.deepEqual(
    getSharedProviderSuggestedModels('openrouter'),
    getSharedProviderSuggestedModels('airjelly')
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
})

test('resolveModelContextWindow handles exact, provider-prefixed, and version-suffixed models', () => {
  assert.equal(resolveModelContextWindow('gpt-5.5'), 200_000)
  assert.equal(resolveModelContextWindow('openai/gpt-5.5:latest'), 1_050_000)
  assert.equal(resolveModelContextWindow('unknown-model'), 128_000)
})
