import { describe, expect, test } from 'bun:test'

import type { ChatConfig, CloudManagedModelConfig } from '@velaros/ipc'
import { DefaultChatConfig } from '@shared/constants/config'

import {
  buildAvailableProviderModelOptions,
  buildVelarManagedTierOptions,
  getVelarManagedTierSelectionValue,
} from '../../../../../../src/renderer/src/utils/model/modelOptions.utils'

const ManagedModel: CloudManagedModelConfig = {
  enabled: true,
  access: 'admin-authorized',
  providerId: 'velar',
  displayName: 'Velar',
  managed: true,
  protocol: 'openai-chat-completions',
  endpointPath: '/v1/model',
  defaultModel: 'velar/auto',
  routePolicy: {
    selectedTier: 'balance',
    tiers: [
      { tier: 'free', displayName: 'Free', status: 'available' },
      { tier: 'lite', displayName: 'Lite', status: 'available' },
      { tier: 'balance', displayName: 'Balance', status: 'available' },
      { tier: 'pro', displayName: 'Pro', status: 'available' },
      { tier: 'extra', displayName: 'Extra', status: 'available' },
    ],
  },
  models: [{ id: 'velar/auto', label: 'Velar Auto', task: 'auto' }],
}

const translate = (key: string): string => key

describe('Velar managed model defaults', () => {
  test('does not make an authorization-gated provider the install default', () => {
    expect(DefaultChatConfig.provider).not.toBe('velar')
  })

  test('exposes five tiers to an explicitly authorized account', () => {
    expect(buildVelarManagedTierOptions(ManagedModel, translate)).toEqual(
      ManagedModel.routePolicy.tiers.map((tier) => ({
        value: `velar-tier:${tier.tier}`,
        label: tier.displayName,
        disabled: false,
        description: undefined,
      }))
    )
    expect(getVelarManagedTierSelectionValue(ManagedModel)).toBe('velar-tier:balance')
  })

  test('never falls back to shared Velar auto or embedding options without authorization', () => {
    const config: ChatConfig = {
      provider: 'velar',
      apiKey: '',
      baseURL: '',
      model: 'velar/auto',
      systemPromptAppend: '',
    }
    const providers = buildAvailableProviderModelOptions({
      config,
      providerRuntimeConfigs: [],
      selectedProvider: 'velar',
      selectedModel: 'velar/embedding',
      t: translate,
    })

    expect(providers.some((provider) => provider.value === 'velar')).toBeFalse()
    expect(
      providers.flatMap((provider) => provider.models).map((model) => model.value)
    ).not.toContain('velar/embedding')
  })
})
