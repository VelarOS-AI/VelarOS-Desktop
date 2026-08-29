import { describe, expect, test } from 'bun:test'

import type { ChatConfig, CloudManagedModelConfig } from '@velaros/ipc'
import { DefaultChatConfig } from '@shared/constants/config'
import { resolveDesktopProviderModel } from '@shared/model/DesktopModelCatalog'

import {
  buildAvailableProviderModelOptions,
  buildVelarManagedModelOptions,
  getVelarManagedModelSelectionValue,
} from '../../../../../../src/renderer/src/utils/model/modelOptions.utils'

const ManagedModel: CloudManagedModelConfig = {
  enabled: true,
  access: 'admin-authorized',
  providerId: 'velar',
  displayName: 'VelarOS',
  managed: true,
  protocol: 'openai-chat-completions',
  endpointPath: '/v1/model',
  defaultModel: 'velar/auto',
  routePolicy: {
    selectedTier: 'balance',
    selectedModel: 'VelarOS/openai/gpt-5.6-terra',
    defaults: {
      daily: 'VelarOS/openai/gpt-5.6-luna',
      project: 'VelarOS/openai/gpt-5.6-terra',
    },
    tiers: [
      { tier: 'free', displayName: 'Free', status: 'available' },
      { tier: 'lite', displayName: 'Lite', status: 'available' },
      { tier: 'balance', displayName: 'Balance', status: 'available' },
      { tier: 'pro', displayName: 'Pro', status: 'available' },
      { tier: 'extra', displayName: 'Extra', status: 'available' },
    ],
    models: [
      {
        id: 'VelarOS/openai/gpt-5.6-luna',
        label: 'VelarOS/openai/gpt-5.6-luna',
        rank: 1,
        useCases: ['daily'],
        status: 'available',
        upstreamName: 'OpenAI: GPT-5.6 Luna',
        description: 'Fast daily assistant.',
        contextLength: 1_050_000,
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
        supportedParameters: ['reasoning', 'tools', 'structured_outputs'],
        pricing: {
          currency: 'USD',
          inputUsdPerMillion: 0.2,
          outputUsdPerMillion: 1.2,
          source: 'openrouter',
          updatedAt: '2026-08-24T00:00:00.000Z',
        },
      },
      {
        id: 'VelarOS/openai/gpt-5.6-terra',
        label: 'VelarOS/openai/gpt-5.6-terra',
        rank: 2,
        useCases: ['project'],
        status: 'available',
      },
    ],
  },
  models: [{ id: 'velar/auto', label: 'Velar Auto', task: 'auto' }],
}

const translate = (key: string): string => key

describe('Velar managed model defaults', () => {
  test('does not make an authorization-gated provider the install default', () => {
    expect(DefaultChatConfig.provider).not.toBe('velar')
  })

  test('exposes concrete VelarOS models with OpenRouter reference pricing', () => {
    expect(buildVelarManagedModelOptions(ManagedModel, translate)).toEqual([
      {
        value: 'velar-model:VelarOS/openai/gpt-5.6-luna',
        label: 'VelarOS/openai/gpt-5.6-luna',
        help: 'Fast daily assistant.\nchat.modelOpenRouterStrengths\nchat.modelOpenRouterContext\nchat.modelOpenRouterPrice',
        disabled: false,
        description: 'OpenAI: GPT-5.6 Luna',
      },
      {
        value: 'velar-model:VelarOS/openai/gpt-5.6-terra',
        label: 'VelarOS/openai/gpt-5.6-terra',
        help: undefined,
        disabled: false,
        description: undefined,
      },
    ])
    expect(buildVelarManagedModelOptions(ManagedModel, translate, 'daily')).toHaveLength(1)
    expect(getVelarManagedModelSelectionValue(ManagedModel)).toBe(
      'velar-model:VelarOS/openai/gpt-5.6-terra'
    )
    expect(resolveDesktopProviderModel('velar', 'VelarOS/openai/gpt-5.6-terra')).toBe(
      'VelarOS/openai/gpt-5.6-terra'
    )
  })

  test('never falls back to shared Velar auto or embedding options without authorization', () => {
    const config: ChatConfig = {
      provider: 'velar',
      apiKey: '',
      baseURL: '',
      model: 'velar/auto',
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

  test('uses the chat-fetched gateway catalog and removes the auto placeholder', () => {
    const config: ChatConfig = {
      provider: 'openai-compatible-gateway',
      apiKey: 'test-key',
      baseURL: 'https://gateway.example/v1',
      model: 'auto',
    }
    const providerRuntimeConfigs = [
      {
        provider: 'openai-compatible-gateway' as const,
        enabled: true,
        apiKey: config.apiKey,
        baseURL: config.baseURL,
        defaultModel: config.model,
      },
    ]
    const providers = buildAvailableProviderModelOptions({
      config,
      providerRuntimeConfigs,
      selectedProvider: 'openai-compatible-gateway',
      selectedModel: 'auto',
      providerCatalogs: {
        'openai-compatible-gateway': {
          provider: 'openai-compatible-gateway',
          source: 'remote',
          fetchedAt: Date.now(),
          models: [
            { id: 'auto', label: 'auto' },
            { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' },
          ],
        },
      },
      t: translate,
    })

    const gateway = providers.find(
      (provider) => provider.value === 'openai-compatible-gateway'
    )
    expect(gateway?.defaultModel).toBe('gpt-5.6-sol')
    expect(gateway?.models.map((model) => model.value)).toEqual(['gpt-5.6-sol'])
  })
})
