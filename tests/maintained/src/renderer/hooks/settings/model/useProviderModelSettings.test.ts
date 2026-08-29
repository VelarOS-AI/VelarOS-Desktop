import type {
  ChatProviderId,
  ProviderModelCatalog,
  ProviderScriptManifest,
} from '@velaros-ai/model'
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { buildProviderSuggestedModelOptions } from '../../../../../../../src/renderer/src/utils/model/providerSuggestedModelOptions.utils'
import {
  resolveProviderApiKeyInputValue,
  resolveProviderBaseURLInputValue,
} from '../../../../../../../src/renderer/src/hooks/settings/model/useProviderModelSettings'

const ProviderId = 'fixture-provider' as ChatProviderId
const Manifest: ProviderScriptManifest = {
  id: ProviderId,
  label: 'Fixture Provider',
  description: 'Test-only injected provider.',
  defaultBaseURL: 'https://example.invalid/v1',
  defaultApiKey: '',
  apiKeyOptional: true,
  baseURLConfigurable: false,
  enabledByDefault: true,
  defaultModel: 'automatic',
  models: [
    { id: 'automatic', label: 'Automatic', available: true },
    { id: 'fast', label: 'Fast', available: true },
  ],
}

void describe('injected provider model availability', () => {
  void test('an edited Base URL wins over the provider default, including an empty draft', () => {
    const runtimeConfig = { baseURL: 'http://localhost:3001/v1' }
    const preset = { defaultBaseURL: 'http://localhost:3001/v1' }

    assert.equal(
      resolveProviderBaseURLInputValue(
        ProviderId,
        { [ProviderId]: 'https://gateway.example/v1' },
        runtimeConfig,
        preset
      ),
      'https://gateway.example/v1'
    )
    assert.equal(
      resolveProviderBaseURLInputValue(ProviderId, { [ProviderId]: '' }, runtimeConfig, preset),
      ''
    )
  })

  void test('an API key draft survives stale persisted snapshots, including an empty draft', () => {
    const runtimeConfig = { apiKey: 'stale-persisted-key' }
    const preset = { defaultApiKey: '' }

    assert.equal(
      resolveProviderApiKeyInputValue(
        ProviderId,
        { [ProviderId]: 'current-user-input' },
        runtimeConfig,
        preset
      ),
      'current-user-input'
    )
    assert.equal(
      resolveProviderApiKeyInputValue(ProviderId, { [ProviderId]: '' }, runtimeConfig, preset),
      ''
    )
  })

  void test('remote availability overrides the initial manifest option', () => {
    const catalog: ProviderModelCatalog = {
      provider: ProviderId,
      source: 'remote',
      fetchedAt: Date.now(),
      models: [
        { id: 'automatic', label: 'Automatic', available: true },
        { id: 'fast', label: 'Fast', available: false },
      ],
    }

    const options = buildProviderSuggestedModelOptions({
      provider: ProviderId,
      currentModel: 'automatic',
      catalog,
      providerRuntimeConfigs: [
        {
          provider: ProviderId,
          enabled: true,
          apiKey: '',
          baseURL: Manifest.defaultBaseURL,
          defaultModel: Manifest.defaultModel,
          providerScript: Manifest,
        },
      ],
    })

    assert.equal(options.find((option) => option.value === 'automatic')?.disabled, false)
    assert.equal(options.find((option) => option.value === 'fast')?.disabled, true)
  })
})
