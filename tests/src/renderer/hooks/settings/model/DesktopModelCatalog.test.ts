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
  getDesktopDefaultProviderRuntimeConfig,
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
  const codex = getDesktopModelProviderPreset('openai-responses')
  assert.equal(codex.label, 'Codex CLI')
  assert.equal(codex.baseURLConfigurable, true)
  assert.equal(codex.adapterKind, 'openai-sdk')
  assert.equal(codex.defaultModel, '')
  assert.equal(getDesktopModelProviderPreset('velaros').label, 'VelarOS')
  assert.equal(getDesktopModelProviderPreset('velar-dev').label, 'VelarOS-Dev')
  assert.deepEqual(getDesktopModelProviderPreset('openai-compatible-gateway').modelSuggestions, [])
  assert.equal(resolveDesktopProviderModel('openai-compatible-gateway', 'auto'), '')
  assert.equal(
    resolveDesktopProviderModel('openai-compatible-gateway', 'gpt-5.6-sol'),
    'gpt-5.6-sol'
  )
})

function createInjectedRuntime(
  id: string,
  model: string,
  enabledByDefault = true
): AgentProviderRuntimeConfig {
  const provider = id as ChatProviderId
  const providerScript: ProviderScriptManifest = {
    id: provider,
    label: id,
    description: `${id} fixture`,
    defaultBaseURL: 'https://example.invalid/v1',
    defaultApiKey: '',
    apiKeyOptional: true,
    baseURLConfigurable: false,
    enabledByDefault,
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

void test('service configuration preserves explicit clearing and disabling', () => {
  const runtime = {
    provider: 'openai' as const,
    enabled: false,
    apiKey: '',
    baseURL: 'https://new.example/v1',
    defaultModel: 'new',
  }
  assert.deepEqual(resolveDesktopProviderRuntimeConfig('openai', [runtime]), runtime)
  assert.deepEqual(
    resolveDesktopProviderRuntimeConfig('openai', []),
    getDesktopDefaultProviderRuntimeConfig('openai')
  )
})

void test('unknown and retired providers cannot silently select a different service', () => {
  for (const provider of ['missing-provider', 'ollama'] as ChatProviderId[]) {
    assert.throws(() => getDesktopModelProviderPreset(provider), { code: 'VALIDATION' })
    assert.throws(() => getDesktopDefaultProviderRuntimeConfig(provider), { code: 'VALIDATION' })
    assert.throws(() => resolveDesktopProviderRuntimeConfig(provider, []), { code: 'VALIDATION' })
  }
})

void test('single-provider defaults retain the same manifest settings as the full directory', () => {
  const injected = createInjectedRuntime('fixture-disabled', 'fixture-model', false)
  const defaults = createDesktopDefaultProviderRuntimeConfigs([injected])
  assert.deepEqual(
    getDesktopDefaultProviderRuntimeConfig(injected.provider, [injected]),
    defaults.find((entry) => entry.provider === injected.provider)
  )
  assert.equal(getDesktopDefaultProviderRuntimeConfig(injected.provider, [injected]).enabled, false)
})
