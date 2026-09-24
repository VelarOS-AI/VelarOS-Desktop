import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ProviderScriptManifest,
} from '@velaros-ai/model'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  BuiltInDesktopModelProviderPresets,
  getDesktopModelProviderPreset,
  listDesktopModelProviderPresets,
  resolveDesktopProviderModel,
} from '../../../../../../../src/shared/model/DesktopModelCatalog'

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
