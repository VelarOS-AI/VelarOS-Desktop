import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatConfig } from '@velaros/ipc'

import {
  buildAvailableProviderModelOptions,
  resolveEffectiveProviderModelSelection,
} from '@/utils/model/modelOptions.utils'

void test('an explicit session selection works without loading the global chat default', () => {
  assert.deepEqual(
    resolveEffectiveProviderModelSelection({
      config: null,
      providerRuntimeConfigs: [
        {
          provider: 'openai-compatible-gateway',
          enabled: true,
          apiKey: '',
          baseURL: 'https://gateway.example/v1',
          defaultModel: 'runtime-model',
        },
      ],
      selectedProvider: 'openai-compatible-gateway',
      selectedModel: 'session-model',
    }),
    { provider: 'openai-compatible-gateway', model: 'session-model' }
  )
  assert.equal(
    resolveEffectiveProviderModelSelection({
      config: null,
      providerRuntimeConfigs: [],
      selectedProvider: null,
      selectedModel: '',
    }),
    null
  )
})

void test('an unavailable provider is retained for display and can be explicitly replaced', () => {
  const config: ChatConfig = {
    provider: 'missing-provider' as ChatConfig['provider'],
    model: 'chosen-model',
  }
  assert.deepEqual(
    resolveEffectiveProviderModelSelection({
      config,
      providerRuntimeConfigs: [],
      selectedProvider: null,
      selectedModel: '',
    }),
    config
  )
  assert.deepEqual(
    resolveEffectiveProviderModelSelection({
      config,
      providerRuntimeConfigs: [],
      selectedProvider: 'openai-compatible-gateway',
      selectedModel: 'chosen-model',
    }),
    { provider: 'openai-compatible-gateway', model: 'chosen-model' }
  )
  assert.doesNotThrow(() =>
    buildAvailableProviderModelOptions({
      config,
      providerRuntimeConfigs: [],
      selectedProvider: null,
      selectedModel: '',
      t: (key) => key,
    })
  )
})

void test('a model matching the old global value remains an explicit choice on a different provider', () => {
  assert.deepEqual(
    resolveEffectiveProviderModelSelection({
      config: { provider: 'openai', model: 'same-model' },
      providerRuntimeConfigs: [
        {
          provider: 'openai-compatible-gateway',
          enabled: true,
          apiKey: '',
          baseURL: '',
          defaultModel: 'other-model',
        },
      ],
      selectedProvider: 'openai-compatible-gateway',
      selectedModel: 'same-model',
    }),
    { provider: 'openai-compatible-gateway', model: 'same-model' }
  )
})
