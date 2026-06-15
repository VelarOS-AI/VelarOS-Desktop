/**
 * @test-meta
 * title: 模型选项工具函数
 * summary: 渲染层 · 工具函数工具函数：模型选项的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { afterEach, beforeEach, test } from 'bun:test'

import type { AgentProviderRuntimeConfig, ChatConfig } from '@velaros/core/types'

import {
  buildAvailableProviderModelOptions,
  buildComposerModelOptions,
  createModelSelectOption,
  resolveEffectiveProviderModelSelection,
} from '../../../renderer/src/utils/model/modelOptions.utils'
import {
  getProviderValidationSignature,
  rememberProviderValidation,
} from '../../../renderer/src/utils/model/providerValidation.utils'

const fakeStorage = new Map<string, string>()
const fakeLocalStorage = {
  getItem: (key: string) => fakeStorage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    fakeStorage.set(key, value)
  },
  removeItem: (key: string) => {
    fakeStorage.delete(key)
  },
  clear: () => fakeStorage.clear(),
}
const globals = globalThis as Record<string, unknown>
const t = (key: string) => key

beforeEach(() => {
  fakeStorage.clear()
  if (!globals.window) {
    globals.window = { localStorage: fakeLocalStorage }
    return
  }

  ;(globals.window as Record<string, unknown>).localStorage = fakeLocalStorage
})

afterEach(() => {
  fakeStorage.clear()
})

test('composer model options replace AirJelly auto with resolved runtime model', () => {
  assert.deepEqual(
    buildComposerModelOptions({
      provider: 'airjelly',
      defaultModel: 'auto',
      selectedModel: 'anthropic/claude-sonnet-4.6',
      options: [
        { value: 'auto', label: 'Auto' },
        { value: 'lite', label: 'Lite' },
        { value: 'pro', label: 'Pro' },
        { value: 'ultra', label: 'Ultra' },
      ],
    }),
    [
      { value: 'anthropic/claude-sonnet-4.6', label: 'anthropic/claude-sonnet-4.6' },
      { value: 'lite', label: 'Lite' },
      { value: 'pro', label: 'Pro' },
      { value: 'ultra', label: 'Ultra' },
    ]
  )
})

test('composer model options label AirJelly Gateway tiers for the shared model menu', () => {
  assert.deepEqual(
    ['auto', 'lite', 'pro', 'ultra'].map((model) => createModelSelectOption('airjelly', model, t)),
    [
      { value: 'auto', label: 'Auto' },
      { value: 'lite', label: 'Lite' },
      { value: 'pro', label: 'Pro' },
      { value: 'ultra', label: 'Ultra' },
    ]
  )
})

test('composer model options keep non-AirJelly options unchanged', () => {
  const options = [{ value: 'gpt-5.5', label: 'gpt-5.5' }]

  assert.equal(
    buildComposerModelOptions({
      provider: 'openai',
      defaultModel: 'gpt-5.5',
      selectedModel: '',
      options,
    }),
    options
  )
})

test('available provider model options reuse the shared AirJelly model tier menu', () => {
  const config: ChatConfig = {
    provider: 'airjelly',
    apiKey: 'airjelly-dev',
    baseURL: 'https://airjelly-server-production.up.railway.app',
    model: 'auto',
    systemPromptAppend: '',
  }
  const providerRuntimeConfigs: AgentProviderRuntimeConfig[] = [
    {
      provider: 'airjelly',
      enabled: true,
      apiKey: 'airjelly-dev',
      baseURL: 'https://airjelly-server-production.up.railway.app',
      defaultModel: 'auto',
    },
  ]

  rememberProviderValidation(
    getProviderValidationSignature(
      'airjelly',
      'airjelly-dev',
      'https://airjelly-server-production.up.railway.app'
    ),
    'valid',
    null
  )

  const options = buildAvailableProviderModelOptions({
    config,
    providerRuntimeConfigs,
    selectedProvider: null,
    selectedModel: '',
    t,
  })
  const airJellyOptions = options.find((option) => option.value === 'airjelly')

  assert.deepEqual(
    airJellyOptions?.models.map((model) => model.value),
    ['auto', 'lite', 'pro', 'ultra']
  )
  assert.deepEqual(
    airJellyOptions?.models.map((model) => model.label),
    ['Auto', 'Lite', 'Pro', 'Ultra']
  )
})

test('available provider model options only expose validated runtime providers', () => {
  const previousChatModel = process.env.VELAROS_OLLAMA_CHAT_MODEL
  delete process.env.VELAROS_OLLAMA_CHAT_MODEL

  const config: ChatConfig = {
    provider: 'openrouter',
    apiKey: 'openrouter-key',
    baseURL: 'https://openrouter.ai/api/v1',
    model: 'openrouter/auto',
    systemPromptAppend: '',
  }
  const providerRuntimeConfigs: AgentProviderRuntimeConfig[] = [
    {
      provider: 'openrouter',
      enabled: true,
      apiKey: 'openrouter-key',
      baseURL: 'https://openrouter.ai/api/v1',
      defaultModel: 'openrouter/auto',
    },
    {
      provider: 'openai',
      enabled: true,
      apiKey: 'openai-key',
      baseURL: 'https://api.openai.com/v1',
      defaultModel: 'gpt-5.5',
    },
  ]

  rememberProviderValidation(
    getProviderValidationSignature('openrouter', 'openrouter-key', 'https://openrouter.ai/api/v1'),
    'valid',
    null
  )

  try {
    const options = buildAvailableProviderModelOptions({
      config,
      providerRuntimeConfigs,
      selectedProvider: null,
      selectedModel: '',
      t,
    })

    assert.deepEqual(
      options.map((option) => option.value),
      ['openrouter']
    )
    assert.equal(options[0]?.defaultModel, 'openrouter/auto')
  } finally {
    if (previousChatModel === undefined) {
      delete process.env.VELAROS_OLLAMA_CHAT_MODEL
    } else {
      process.env.VELAROS_OLLAMA_CHAT_MODEL = previousChatModel
    }
  }
})

test('available provider model options keep the effective selection visible before validation', () => {
  const config: ChatConfig = {
    provider: 'freellmapi',
    apiKey: 'gateway-key',
    baseURL: 'http://localhost:3001/v1',
    model: 'auto',
    systemPromptAppend: '',
  }
  const providerRuntimeConfigs: AgentProviderRuntimeConfig[] = [
    {
      provider: 'freellmapi',
      enabled: true,
      apiKey: 'gateway-key',
      baseURL: 'http://localhost:3001/v1',
      defaultModel: 'auto',
    },
    {
      provider: 'openai',
      enabled: true,
      apiKey: 'openai-key',
      baseURL: 'https://api.openai.com/v1',
      defaultModel: 'gpt-5.5',
    },
  ]

  const options = buildAvailableProviderModelOptions({
    config,
    providerRuntimeConfigs,
    selectedProvider: null,
    selectedModel: '',
    t,
  })

  assert.ok(options.some((option) => option.value === 'freellmapi'))
  assert.equal(options.find((option) => option.value === 'freellmapi')?.defaultModel, 'auto')
  assert.equal(
    options.some((option) => option.value === 'openai'),
    false
  )
})

test('provider validation signature changes when custom adapter source changes', () => {
  const firstSignature = getProviderValidationSignature('custom', '', '', {
    kind: 'js',
    providerId: 'custom',
    filename: 'adapter.js',
    source: 'module.exports.createLanguageModelFactory = () => () => ({})',
  })
  const secondSignature = getProviderValidationSignature('custom', '', '', {
    kind: 'js',
    providerId: 'custom',
    filename: 'adapter.js',
    source: 'module.exports.createLanguageModelFactory = () => 123',
  })

  assert.notEqual(firstSignature, secondSignature)
  assert.doesNotMatch(firstSignature, /createLanguageModelFactory/)
})

test('available provider model options only expose configured Ollama chat model', () => {
  const previousChatModel = process.env.VELAROS_OLLAMA_CHAT_MODEL
  process.env.VELAROS_OLLAMA_CHAT_MODEL = 'qwen2.5-coder:7b'

  try {
    const config: ChatConfig = {
      provider: 'openrouter',
      apiKey: 'openrouter-key',
      baseURL: 'https://openrouter.ai/api/v1',
      model: 'openrouter/auto',
      systemPromptAppend: '',
    }
    const providerRuntimeConfigs: AgentProviderRuntimeConfig[] = [
      {
        provider: 'ollama',
        enabled: true,
        apiKey: 'ollama',
        baseURL: 'http://localhost:11434/v1',
        defaultModel: 'qwen2.5-coder:7b',
      },
    ]

    const options = buildAvailableProviderModelOptions({
      config,
      providerRuntimeConfigs,
      selectedProvider: 'ollama',
      selectedModel: '',
      t,
    })
    const ollamaOptions = options.find((option) => option.value === 'ollama')

    assert.deepEqual(
      ollamaOptions?.models.map((model) => model.value),
      ['qwen2.5-coder:7b']
    )
  } finally {
    if (previousChatModel === undefined) {
      delete process.env.VELAROS_OLLAMA_CHAT_MODEL
    } else {
      process.env.VELAROS_OLLAMA_CHAT_MODEL = previousChatModel
    }
  }
})

test('effective provider model selection ignores stale config model after provider switch', () => {
  const previousChatModel = process.env.VELAROS_OLLAMA_CHAT_MODEL
  process.env.VELAROS_OLLAMA_CHAT_MODEL = 'qwen2.5-coder:7b'

  try {
    const config: ChatConfig = {
      provider: 'openrouter',
      apiKey: 'openrouter-key',
      baseURL: 'https://openrouter.ai/api/v1',
      model: 'openrouter/auto',
      systemPromptAppend: '',
    }
    const providerRuntimeConfigs: AgentProviderRuntimeConfig[] = [
      {
        provider: 'ollama',
        enabled: true,
        apiKey: 'ollama',
        baseURL: 'http://localhost:11434/v1',
        defaultModel: 'qwen2.5-coder:7b',
      },
    ]

    const selection = resolveEffectiveProviderModelSelection({
      config,
      providerRuntimeConfigs,
      selectedProvider: 'ollama',
      selectedModel: 'openrouter/auto',
    })

    assert.deepEqual(selection, {
      provider: 'ollama',
      model: 'qwen2.5-coder:7b',
    })
  } finally {
    if (previousChatModel === undefined) {
      delete process.env.VELAROS_OLLAMA_CHAT_MODEL
    } else {
      process.env.VELAROS_OLLAMA_CHAT_MODEL = previousChatModel
    }
  }
})
