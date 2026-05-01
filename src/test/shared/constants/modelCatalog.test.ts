import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../shared/extensions'
import {
  AirJellyGatewayBaseURL,
  ChatProviderPresets,
  createDefaultProviderRuntimeConfigs,
  DefaultChatConfig,
  resolveChatBaseURL,
} from '../../../shared/constants/chat'
import {
  AirJellyAutoModelId,
  AirJellyAutoFallbackContextWindow,
  DefaultProviderModels,
  getResolvedProviderModel,
  getSharedProviderSuggestedModels,
  getVisibleProviderModels,
  OpenRouterFreeModelId,
  resolveAirJellyAutoContextWindow,
  resolveModelContextWindow,
  resolveOpenRouterCompatibleModelContextWindow,
  resolveProviderModelSelection,
} from '../../../shared/constants/modelCatalog'

test('model catalog hides OpenAI-only model aliases outside the OpenAI provider', () => {
  const models = ['deepseek/deepseek-v3.2', 'gpt-4o-mini', 'openai/gpt-4o-mini']

  assert.deepEqual(getVisibleProviderModels('openrouter', models), ['deepseek/deepseek-v3.2'])
  assert.deepEqual(getVisibleProviderModels('openai', models), models)
})

test('model catalog keeps provider defaults inside visible suggestions', () => {
  ChatProviderPresets.forEach((preset) => {
    assert.ok(
      getSharedProviderSuggestedModels(preset.id).includes(DefaultProviderModels[preset.id]),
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
  assert.deepEqual(getSharedProviderSuggestedModels('airjelly'), [AirJellyAutoModelId])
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
    resolveAirJellyAutoContextWindow('provider/model-not-in-catalog', 'openrouter'),
    AirJellyAutoFallbackContextWindow
  )
})
