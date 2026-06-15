/**
 * @test-meta
 * title: 模型目录
 * summary: 共享 · 常量：验证模型目录的核心行为与回归场景。
 * area: shared
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  ChatProviderPresets,
  createDefaultProviderRuntimeConfigs,
  DefaultChatConfig,
  getModelProviderIdsByAdapterKind,
  getModelProviderManifest,
  ModelProviderManifests,
} from '@velaros/core/constants/chat'
import {
  AirJellyAutoFallbackContextWindow,
  AirJellyAutoModelId,
  AirJellyModelTierIds,
  DefaultProviderModels,
  DirectOpenAICompatibleProviderIds,
  getResolvedProviderModel,
  getSharedProviderSuggestedModels,
  getVisibleProviderModels,
  isAirJellyModelTierId,
  OpenRouterCompatibleProviderIds,
  OpenRouterFreeModelId,
  resolveAirJellyAutoContextWindow,
  resolveModelContextWindow,
  resolveOpenRouterCompatibleModelContextWindow,
  resolveProviderModelSelection,
} from '@velaros/core/constants/modelCatalog'
import type { ChatProviderId } from '@velaros/core/types'

const GenericGatewayProviderId = 'freellmapi' as ChatProviderId

test('model catalog hides OpenAI-only model aliases outside the OpenAI provider', () => {
  const models = ['deepseek/deepseek-v3.2', 'gpt-4o-mini', 'openai/gpt-4o-mini']

  assert.deepEqual(getVisibleProviderModels('openrouter', models), ['deepseek/deepseek-v3.2'])
  assert.deepEqual(getVisibleProviderModels('openai', models), models)
})

test('model provider manifests bind presets to adapter and validation policies', () => {
  assert.deepEqual(
    ModelProviderManifests.map((manifest) => manifest.id),
    ChatProviderPresets.map((preset) => preset.id)
  )
  assert.deepEqual(getModelProviderIdsByAdapterKind('openai-sdk'), [
    ...OpenRouterCompatibleProviderIds,
    'openai',
  ])
  assert.deepEqual(getModelProviderIdsByAdapterKind('openai-compatible'), [
    ...DirectOpenAICompatibleProviderIds,
  ])
  assert.deepEqual(getModelProviderIdsByAdapterKind('anthropic-sdk'), ['anthropic'])
  assert.deepEqual(getModelProviderIdsByAdapterKind('google-sdk'), ['google'])
  assert.deepEqual(getModelProviderIdsByAdapterKind('deepseek-sdk'), ['deepseek'])
  assert.deepEqual(getModelProviderIdsByAdapterKind('custom-js'), ['custom'])

  ChatProviderPresets.forEach((preset) => {
    assert.equal(getModelProviderManifest(preset.id).defaultModel, preset.defaultModel)
    assert.equal(preset.defaultModel, DefaultProviderModels[preset.id] ?? '')
  })

  assert.equal(getModelProviderManifest('openrouter').validationKind, 'openrouter-key')
  assert.equal(getModelProviderManifest('google').validationKind, 'google-models')
  assert.equal(getModelProviderManifest('custom').validationKind, 'custom-adapter-source')

  assert.equal(getModelProviderManifest(GenericGatewayProviderId).label, 'OpenAI-compatible Gateway')
  assert.equal(getModelProviderManifest(GenericGatewayProviderId).adapterKind, 'openai-compatible')
  assert.equal(
    getModelProviderManifest(GenericGatewayProviderId).validationKind,
    'openai-compatible-models'
  )
  assert.equal(getModelProviderManifest(GenericGatewayProviderId).debugOnly, undefined)
  assert.equal(getModelProviderManifest(GenericGatewayProviderId).baseURLConfigurable, true)

  if (ChatProviderPresets.some((preset) => preset.id === 'airjelly')) {
    assert.deepEqual(getModelProviderIdsByAdapterKind('airjelly-gateway'), ['airjelly'])
    assert.equal(getModelProviderManifest('airjelly').validationKind, 'airjelly-agent-config')
  }
})

test('model catalog keeps provider defaults inside visible suggestions', () => {
  ChatProviderPresets.forEach((preset) => {
    const defaultModel = DefaultProviderModels[preset.id]
    if (!defaultModel) return

    assert.ok(
      getSharedProviderSuggestedModels(preset.id).includes(defaultModel),
      `${preset.id} default model should be visible`
    )
  })
})

test('native Anthropic and Google providers expose direct model ids', () => {
  assert.equal(DefaultProviderModels.anthropic, 'claude-sonnet-4-6')
  assert.deepEqual(getSharedProviderSuggestedModels('anthropic').slice(0, 3), [
    'claude-sonnet-4-6',
    'claude-opus-4-7',
    'claude-opus-4-6',
  ])

  assert.equal(DefaultProviderModels.google, 'gemini-3.1-pro-preview')
  assert.ok(getSharedProviderSuggestedModels('google').includes('gemini-2.5-flash'))
})

test('OpenAI-compatible direct providers expose mainstream defaults', () => {
  assert.equal(DefaultProviderModels.xai, 'grok-4.20')
  assert.equal(DefaultProviderModels.qwen, 'qwen3.6-plus')
  assert.equal(DefaultProviderModels.moonshot, 'kimi-k2.6')
  assert.equal(DefaultProviderModels.zhipu, 'glm-5.1')
  assert.equal(DefaultProviderModels.mistral, 'mistral-medium-3.1')
  assert.equal(DefaultProviderModels.minimax, 'MiniMax-M2.7')
  assert.equal(DefaultProviderModels.groq, 'llama-3.3-70b-versatile')
  assert.equal(DefaultProviderModels.volcengine, 'doubao-seed-1-6')
  assert.equal(DefaultProviderModels.ollama, 'gpt-oss:20b')
  assert.equal(DefaultProviderModels.lmstudio, 'openai/gpt-oss-20b')
})

test('DeepSeek direct provider exposes current official OpenAI-compatible models', () => {
  assert.equal(DefaultProviderModels.deepseek, 'deepseek-v4-flash')
  assert.deepEqual(getSharedProviderSuggestedModels('deepseek'), [
    'deepseek-v4-flash',
    'deepseek-v4-pro',
    'deepseek-chat',
    'deepseek-reasoner',
  ])
})

test('AirJelly exposes automatic model selection backed by the Gateway', () => {
  assert.equal(DefaultProviderModels.airjelly, AirJellyAutoModelId)
  assert.deepEqual(getSharedProviderSuggestedModels('airjelly'), [
    AirJellyAutoModelId,
    ...AirJellyModelTierIds,
  ])
})

test('OpenAI-compatible gateway is visible by default with dynamic model ids', () => {
  const runtimeConfig = createDefaultProviderRuntimeConfigs().find(
    (config) => config.provider === GenericGatewayProviderId
  )

  assert.equal(DefaultProviderModels[GenericGatewayProviderId], 'auto')
  assert.deepEqual(getSharedProviderSuggestedModels(GenericGatewayProviderId), ['auto'])
  assert.equal(runtimeConfig?.enabled, true)
  assert.equal(runtimeConfig?.apiKey, '')
  assert.equal(runtimeConfig?.baseURL, 'http://localhost:3001/v1')
  assert.deepEqual(resolveProviderModelSelection(GenericGatewayProviderId, 'gemini-2.5-flash'), {
    model: 'gemini-2.5-flash',
    didFallback: false,
  })
})

test('AirJelly recognizes Gateway model tier selections', () => {
  assert.equal(isAirJellyModelTierId('lite'), true)
  assert.equal(isAirJellyModelTierId('pro'), true)
  assert.equal(isAirJellyModelTierId('ultra'), true)
  assert.equal(isAirJellyModelTierId(AirJellyAutoModelId), false)

  assert.deepEqual(resolveProviderModelSelection('airjelly', 'pro'), {
    model: 'pro',
    didFallback: false,
  })
})

test('AirJelly preserves concrete Gateway model selections once resolved', () => {
  assert.deepEqual(resolveProviderModelSelection('airjelly', 'anthropic/claude-sonnet-4.6'), {
    model: 'anthropic/claude-sonnet-4.6',
    didFallback: false,
  })
  assert.equal(getResolvedProviderModel('airjelly', 'openai/gpt-5.5'), 'openai/gpt-5.5')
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

test('resolveProviderModelSelection preserves valid selections and falls back from unknown ones', () => {
  assert.deepEqual(resolveProviderModelSelection('openrouter', 'deepseek/deepseek-v3.2'), {
    model: 'deepseek/deepseek-v3.2',
    didFallback: false,
  })

  assert.deepEqual(resolveProviderModelSelection('openrouter', 'gpt-4o-mini'), {
    model: 'gpt-4o-mini',
    didFallback: false,
  })
  assert.equal(getResolvedProviderModel('openrouter', 'gpt-4o-mini'), 'gpt-4o-mini')

  assert.deepEqual(resolveProviderModelSelection('openrouter', OpenRouterFreeModelId), {
    model: OpenRouterFreeModelId,
    didFallback: false,
  })

  assert.deepEqual(resolveProviderModelSelection('ollama', 'custom-local-model:latest'), {
    model: 'custom-local-model:latest',
    didFallback: false,
  })

  assert.deepEqual(resolveProviderModelSelection('volcengine', 'my-ark-endpoint-id'), {
    model: 'my-ark-endpoint-id',
    didFallback: false,
  })
})

test('resolveModelContextWindow handles exact, provider-prefixed, and version-suffixed models', () => {
  assert.equal(resolveModelContextWindow('gpt-5.5'), 1_050_000)
  assert.equal(resolveModelContextWindow('openai/gpt-5.5:latest'), 1_050_000)
  assert.equal(resolveModelContextWindow('gpt-5.2-codex'), 400_000)
  assert.equal(resolveModelContextWindow('gpt-5.3-codex-spark'), 128_000)
  assert.equal(resolveModelContextWindow('anthropic/claude-sonnet-4.5'), 200_000)
  assert.equal(resolveModelContextWindow('claude-sonnet-4-6'), 1_000_000)
  assert.equal(resolveModelContextWindow('gemini-3.1-pro-preview'), 1_048_576)
  assert.equal(resolveModelContextWindow('deepseek-v4-pro'), 1_048_576)
  assert.equal(resolveModelContextWindow('grok-4.20'), 2_000_000)
  assert.equal(resolveModelContextWindow(OpenRouterFreeModelId), 200_000)
  assert.equal(resolveModelContextWindow(AirJellyAutoModelId), AirJellyAutoFallbackContextWindow)
  assert.equal(resolveModelContextWindow('unknown-model'), 128_000)
})

test('AirJelly auto context windows use the OpenRouter-compatible catalog with a 200K fallback', () => {
  assert.equal(resolveOpenRouterCompatibleModelContextWindow('openai/gpt-5.5'), 1_050_000)
  assert.equal(resolveAirJellyAutoContextWindow('gpt-5.4', 'openai'), 1_050_000)
  assert.equal(
    resolveAirJellyAutoContextWindow('anthropic/us.anthropic.claude-sonnet-4-6', 'anthropic'),
    1_000_000
  )
  assert.equal(
    resolveAirJellyAutoContextWindow('global.anthropic.claude-sonnet-4-6', 'anthropic'),
    1_000_000
  )
  assert.equal(
    resolveAirJellyAutoContextWindow('provider/model-not-in-catalog', 'openrouter'),
    AirJellyAutoFallbackContextWindow
  )
})
