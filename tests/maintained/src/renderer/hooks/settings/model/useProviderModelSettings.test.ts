import type { ChatProviderId } from '@velaros-ai/model'
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  resolveProviderApiKeyInputValue,
  resolveProviderBaseURLInputValue,
} from '../../../../../../../src/renderer/src/hooks/settings/model/useProviderModelSettings'

const ProviderId = 'fixture-provider' as ChatProviderId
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
})
