import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'

import { registerProviderScriptManifests } from '@velaros-ai/core/constants/chat'
import type {
  ChatProviderId,
  ProviderModelCatalog,
  ProviderScriptManifest,
} from '@velaros-ai/core/types'

import { buildProviderSuggestedModelOptions } from '../../../../../../../apps/desktop/src/renderer/src/utils/model/providerSuggestedModelOptions.utils'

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
  afterEach(() => registerProviderScriptManifests([]))

  void test('remote availability overrides the initial manifest option', () => {
    registerProviderScriptManifests([Manifest])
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
    })

    assert.equal(options.find((option) => option.value === 'automatic')?.disabled, false)
    assert.equal(options.find((option) => option.value === 'fast')?.disabled, true)
  })
})
