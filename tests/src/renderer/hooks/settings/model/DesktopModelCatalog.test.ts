import assert from 'node:assert/strict'
import { test } from 'node:test'

import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ProviderScriptManifest,
} from '@velaros-ai/velaros/model'

import {
  BuiltInDesktopModelProviderPresets,
  createDesktopDefaultProviderRuntimeConfigs,
  getDesktopModelProviderPreset,
  listDesktopModelProviderPresets,
  resolveDesktopProviderModel,
  resolveDesktopProviderRuntimeConfig,
} from '../../../../../../src/shared/DesktopModelCatalog'

void test('Desktop built-ins omit arbitrary JS adapters and use concise gateway copy', () => {
  assert.equal(
    BuiltInDesktopModelProviderPresets.some((preset) => preset.adapterKind === 'custom-js'),
    false
  )
  assert.equal(
    getDesktopModelProviderPreset('openai-compatible-gateway').description,
    '连接任意 OpenAI-compatible 聚合网关或本地服务。'
  )
  assert.equal(getDesktopModelProviderPreset('openai-compatible-gateway').defaultModel, '')
  assert.equal(getDesktopModelProviderPreset('velaros').label, 'VelarOS')
  assert.equal(getDesktopModelProviderPreset('velar-dev').label, 'VelarOS-Dev')
  assert.deepEqual(getDesktopModelProviderPreset('openai-compatible-gateway').modelSuggestions, [])
  assert.equal(resolveDesktopProviderModel('openai-compatible-gateway', 'auto'), '')
  assert.equal(
    resolveDesktopProviderModel('openai-compatible-gateway', 'gpt-5.6-sol'),
    'gpt-5.6-sol'
  )
})

function createInjectedRuntime(id: string, model: string): AgentProviderRuntimeConfig {
  const provider = id as ChatProviderId
  const providerScript: ProviderScriptManifest = {
    id: provider,
    label: id,
    description: `${id} fixture`,
    defaultBaseURL: 'https://example.invalid/v1',
    defaultApiKey: '',
    apiKeyOptional: true,
    baseURLConfigurable: false,
    enabledByDefault: true,
    defaultModel: model,
    models: [{ id: model, label: model }],
  }
  return {
    provider,
    enabled: true,
    apiKey: '',
    baseURL: providerScript.defaultBaseURL,
    defaultModel: model,
    providerScript,
  }
}

void test('provider-script projection is isolated to the supplied Desktop config snapshot', () => {
  const first = createInjectedRuntime('fixture-first', 'first-model')
  const second = createInjectedRuntime('fixture-second', 'second-model')

  assert.equal(
    listDesktopModelProviderPresets([first]).some((preset) => preset.id === second.provider),
    false
  )
  assert.equal(
    listDesktopModelProviderPresets([second]).some((preset) => preset.id === first.provider),
    false
  )
  assert.equal(getDesktopModelProviderPreset(first.provider, [first]).defaultModel, 'first-model')
  assert.equal(resolveDesktopProviderModel(second.provider, undefined, [second]), 'second-model')
})

void test('product provider boundaries also apply to enabled injected manifests and defaults', () => {
  const runtimeConfigs = ['ollama', 'lmstudio', 'airjelly'].map((id) =>
    createInjectedRuntime(id, 'legacy-model')
  )
  const presets = listDesktopModelProviderPresets(runtimeConfigs)
  const defaults = createDesktopDefaultProviderRuntimeConfigs(runtimeConfigs)
  for (const runtime of runtimeConfigs) {
    assert.equal(
      presets.some((preset) => preset.id === runtime.provider),
      false
    )
    assert.equal(
      defaults.some((entry) => entry.provider === runtime.provider),
      false
    )
  }
  assert.equal(
    presets.some((preset) => preset.id === 'openai-compatible-gateway'),
    true
  )
  assert.equal(
    presets.some((preset) => preset.id === 'openai'),
    true
  )
})

void test('explicit service configuration wins over obsolete chat credentials, including clearing and disabling', () => {
  const config = {
    provider: 'openai' as const,
    apiKey: 'obsolete',
    baseURL: 'https://old.example/v1',
    model: 'old',
  }
  const runtime = {
    provider: 'openai' as const,
    enabled: false,
    apiKey: '',
    baseURL: 'https://new.example/v1',
    defaultModel: 'new',
  }
  assert.deepEqual(resolveDesktopProviderRuntimeConfig('openai', config, [runtime]), runtime)
  assert.equal(resolveDesktopProviderRuntimeConfig('openai', config, []).apiKey, 'obsolete')
})
