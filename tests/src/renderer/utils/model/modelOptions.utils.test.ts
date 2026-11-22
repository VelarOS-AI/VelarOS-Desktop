import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatConfig } from '@velaros/ipc'

import {
  buildAvailableProviderModelOptions,
  getCloudManagedModelSelectionValue,
  resolveEffectiveProviderModelSelection,
} from '@/utils/model/modelOptions.utils'

void test('a missing network catalog preserves the explicitly selected model and its label', () => {
  const provider = 'openai-compatible-gateway'
  const options = buildAvailableProviderModelOptions({
    config: { provider, model: 'default-model' },
    providerRuntimeConfigs: [],
    selectedProvider: provider,
    selectedModel: 'pinned-model',
    t: (key) => key,
  })
  assert.equal(options[0]?.value, provider)
  assert.equal(options[0]?.defaultModel, 'pinned-model')
  assert.deepEqual(options[0]?.models, [
    { value: 'pinned-model', label: 'pinned-model', disabled: true },
  ])
})

void test('a managed catalog that currently omits the selected model does not show its default', () => {
  assert.equal(
    getCloudManagedModelSelectionValue(
      {
        providerId: 'velar-dev',
        enabled: true,
        access: 'admin-authorized',
        displayName: 'Velar Dev',
        managed: true,
        protocol: 'openai-chat-completions',
        endpointPath: '/v1/velar-dev',
        models: [],
        defaultModel: 'default-model',
      },
      undefined,
      'pinned-model'
    ),
    'pinned-model'
  )
})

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
