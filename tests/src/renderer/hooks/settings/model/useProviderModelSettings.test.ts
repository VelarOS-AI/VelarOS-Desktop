import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type {
  CloudManagedModelConfig,
  CloudVelarDevManagedModelConfig,
  CloudVelarManagedModelConfig,
} from '@velaros/ipc'

import type { ChatProviderId } from '@velaros-ai/velaros/model'

import { listDesktopModelProviderPresets } from '@shared/DesktopModelCatalog'

import {
  buildProviderSettingsOptions,
  isProviderSettingsSelectionEnabled,
  listProviderSettingsConnections,
  resolveProviderApiKeyInputValue,
  resolveProviderBaseURLInputValue,
} from '../../../../../../src/renderer/src/hooks/settings/model/useProviderModelSettings'

const ProviderId = 'fixture-provider' as ChatProviderId
const VelarService: CloudVelarManagedModelConfig = {
  enabled: false,
  unavailableReason: 'disabled',
  access: 'admin-authorized',
  providerId: 'velaros',
  displayName: 'VelarOS',
  managed: true,
  protocol: 'openai-chat-completions',
  endpointPath: '/v1/model',
  defaultModel: 'velaros/auto',
  routePolicy: { selectedTier: 'balance', tiers: [], models: [] },
  models: [],
}
const DevService: CloudVelarDevManagedModelConfig = {
  enabled: true,
  access: 'admin-authorized',
  providerId: 'velar-dev',
  displayName: 'Velar Dev',
  managed: true,
  protocol: 'openai-chat-completions',
  endpointPath: '/v1/velar-dev',
  defaultModel: 'gpt-5.6-sol',
  models: [{ id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', status: 'available' }],
}

function buildSettingsOptions(managedModels: readonly CloudManagedModelConfig[]) {
  return buildProviderSettingsOptions({
    presets: listDesktopModelProviderPresets(),
    selectedProvider: 'velaros',
    providerRuntimeConfigs: [],
    includeDebugProviders: false,
    managedModels,
    t: (key) => key,
  })
}

void test('settings keep gateway names and list each connection under its own protocol in saved order', () => {
  const base = {
    provider: 'openai-responses' as const,
    displayName: 'ark-plan',
    enabled: true,
    baseURL: 'http://localhost:18322/v1',
    apiKey: '',
    defaultModel: '',
  }
  const extra = {
    ...base,
    provider: 'openai-responses:10000000-0000-4000-8000-000000000001' as ChatProviderId,
    baseURL: 'http://localhost:18323/v1',
  }
  const anthropic = { ...base, provider: 'anthropic-messages' as const }
  const configs = [base, anthropic, extra]
  const options = buildProviderSettingsOptions({
    presets: listDesktopModelProviderPresets(configs),
    selectedProvider: extra.provider,
    providerRuntimeConfigs: configs,
    includeDebugProviders: false,
    t: (key) => key,
  })
  assert.equal(options.find((row) => row.value === base.provider)?.label, 'Codex CLI')
  assert.equal(options.find((row) => row.value === anthropic.provider)?.label, 'Anthropic Messages')
  assert.equal(
    options.some((row) => row.value === extra.provider),
    false
  )
  assert.deepEqual(listProviderSettingsConnections(base.provider, configs), [base, extra])
  assert.deepEqual(listProviderSettingsConnections(anthropic.provider, configs), [anthropic])
  const cleared = { ...base, enabled: false, displayName: '', baseURL: '' }
  assert.deepEqual(listProviderSettingsConnections(base.provider, [cleared, extra]), [extra])
})

void describe('injected provider model availability', () => {
  void test('an edited Base URL wins over the provider default, including an empty draft', () => {
    const runtimeConfig = { baseURL: 'http://localhost:3001/v1' }

    assert.equal(
      resolveProviderBaseURLInputValue(
        ProviderId,
        { [ProviderId]: 'https://gateway.example/v1' },
        runtimeConfig
      ),
      'https://gateway.example/v1'
    )
    assert.equal(
      resolveProviderBaseURLInputValue(ProviderId, { [ProviderId]: '' }, runtimeConfig),
      ''
    )
  })

  void test('an API key draft survives stale persisted snapshots, including an empty draft', () => {
    const runtimeConfig = { apiKey: 'stale-persisted-key' }

    assert.equal(
      resolveProviderApiKeyInputValue(
        ProviderId,
        { [ProviderId]: 'current-user-input' },
        runtimeConfig
      ),
      'current-user-input'
    )
    assert.equal(
      resolveProviderApiKeyInputValue(ProviderId, { [ProviderId]: '' }, runtimeConfig),
      ''
    )
  })
})

void describe('Cloud service availability in model settings', () => {
  void test('disables the closed VelarOS service while keeping VelarOS-Dev selectable', () => {
    const options = buildSettingsOptions([VelarService, DevService])
    const velar = options.find((option) => option.value === 'velaros')
    const dev = options.find((option) => option.value === 'velar-dev')

    assert.equal(velar?.label, 'VelarOS')
    assert.equal(velar?.disabled, true)
    assert.equal(velar?.description, 'settings.modelProviderServiceDisabled')
    assert.equal(dev?.label, 'VelarOS-Dev')
    assert.equal(dev?.disabled, false)
    assert.equal(isProviderSettingsSelectionEnabled('velaros', options), false)
    assert.equal(isProviderSettingsSelectionEnabled('velar-dev', options), true)
    assert.equal(options.find((option) => option.value === 'openrouter')?.disabled, false)
  })

  void test('updates selectable services when the Cloud snapshot changes', () => {
    const before = buildSettingsOptions([VelarService, DevService])
    const after = buildSettingsOptions([
      { ...VelarService, enabled: true, unavailableReason: undefined },
      { ...DevService, enabled: false, unavailableReason: 'disabled' },
    ])

    assert.equal(isProviderSettingsSelectionEnabled('velaros', before), false)
    assert.equal(isProviderSettingsSelectionEnabled('velar-dev', before), true)
    assert.equal(isProviderSettingsSelectionEnabled('velaros', after), true)
    assert.equal(isProviderSettingsSelectionEnabled('velar-dev', after), false)
    assert.equal(
      after.find((option) => option.value === 'velar-dev')?.description,
      'settings.modelProviderServiceDisabled'
    )
    assert.notEqual(
      after.find((option) => option.value === 'velaros')?.description,
      'settings.modelProviderServiceDisabled'
    )
  })

  void test('requires each service to be present in the authorized Cloud catalog', () => {
    const devOnly = buildSettingsOptions([DevService])
    const missing = buildSettingsOptions([])
    const unauthorized = buildSettingsOptions([
      { ...DevService, unavailableReason: 'not-authorized' },
    ])
    const unexplainedDisabled = buildSettingsOptions([{ ...DevService, enabled: false }])

    assert.equal(
      devOnly.some((option) => option.value === 'velaros'),
      false
    )
    assert.equal(isProviderSettingsSelectionEnabled('velar-dev', devOnly), true)
    assert.equal(
      missing.some((option) => option.value === 'velaros'),
      false
    )
    assert.equal(
      missing.some((option) => option.value === 'velar-dev'),
      false
    )
    assert.equal(isProviderSettingsSelectionEnabled('velaros', missing), false)
    assert.equal(isProviderSettingsSelectionEnabled(ProviderId, devOnly), false)
    assert.equal(
      unauthorized.some((option) => option.value === 'velar-dev'),
      false
    )
    assert.equal(
      unexplainedDisabled.some((option) => option.value === 'velar-dev'),
      false
    )
  })

  for (const [reason, description] of [
    ['not-configured', 'settings.modelProviderServiceNotConfigured'],
    ['catalog-unavailable', 'settings.modelProviderServiceCatalogUnavailable'],
  ] as const) {
    void test(`explains ${reason} and prevents selection`, () => {
      const options = buildSettingsOptions([
        { ...DevService, enabled: false, unavailableReason: reason, models: [] },
      ])
      const dev = options.find((option) => option.value === 'velar-dev')

      assert.equal(dev?.description, description)
      assert.equal(dev?.disabled, true)
      assert.equal(isProviderSettingsSelectionEnabled('velar-dev', options), false)
    })
  }
})
