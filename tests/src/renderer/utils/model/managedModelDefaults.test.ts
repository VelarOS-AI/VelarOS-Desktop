import type {
  ChatConfig,
  CloudVelarDevManagedModelConfig,
  CloudVelarManagedModelConfig,
} from '@velaros/ipc'
import { afterEach, describe, expect, test } from 'bun:test'

import { DefaultChatConfig } from '@shared/constants/config'
import { resolveDesktopProviderModel } from '@shared/DesktopModelCatalog'

import { translateMessage } from '../../../../../src/renderer/src/i18n/core/i18n.shared'
import {
  buildAvailableProviderModelOptions,
  buildVelarDevManagedModelOptions,
  buildVelarManagedModelOptions,
  getCloudManagedModelSelectionValue,
  getVelarManagedModelSelectionValue,
} from '../../../../../src/renderer/src/utils/model/modelOptions.utils'
import {
  getProviderValidationSignature,
  rememberProviderValidation,
} from '../../../../../src/renderer/src/utils/model/providerValidation.utils'

const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
afterEach(() => {
  if (originalWindowDescriptor)
    Object.defineProperty(globalThis, 'window', originalWindowDescriptor)
  else Reflect.deleteProperty(globalThis, 'window')
})

const ManagedModel: CloudVelarManagedModelConfig = {
  enabled: true,
  access: 'admin-authorized',
  providerId: 'velaros',
  displayName: 'VelarOS',
  managed: true,
  protocol: 'openai-chat-completions',
  endpointPath: '/v1/model',
  defaultModel: 'velaros/auto',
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
  models: [{ id: 'velaros/auto', label: 'Velar Auto', task: 'auto' }],
}

const DevManagedModel: CloudVelarDevManagedModelConfig = {
  enabled: true,
  access: 'admin-authorized',
  providerId: 'velar-dev',
  displayName: 'Velar Dev',
  managed: true,
  protocol: 'openai-chat-completions',
  endpointPath: '/v1/velar-dev',
  defaultModel: 'velar-dev/Z3B0LTUuNi1zb2w',
  models: [
    {
      id: 'velar-dev/Z3B0LTUuNi1zb2w',
      label: 'GPT-5.6 Sol',
      status: 'available',
      ownedBy: 'openai',
      pricing: {
        currency: 'USD',
        inputUsdPerMillion: 1,
        outputUsdPerMillion: 4,
        source: 'velar-dev-config',
        updatedAt: '2026-09-05T00:00:00.000Z',
      },
    },
    {
      id: 'velar-dev/Z3B0LWltYWdlLTE',
      label: 'GPT Image 1',
      status: 'not-configured',
    },
  ],
}

const translate = (key: string): string => key

describe('Velar managed model defaults', () => {
  test('does not make an authorization-gated provider the install default', () => {
    expect(DefaultChatConfig.provider).not.toBe('velaros')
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
    expect(resolveDesktopProviderModel('velaros', 'VelarOS/openai/gpt-5.6-terra')).toBe(
      'VelarOS/openai/gpt-5.6-terra'
    )
  })

  test('renders managed model prices and unconfigured Dev status through the real translator', () => {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const pricedModel = buildVelarManagedModelOptions(ManagedModel, (key, params) =>
        translateMessage(locale, key, params)
      )[0]!
      expect(pricedModel.help).toContain('OpenRouter')
      expect(pricedModel.help).toContain('$0.20')
      expect(pricedModel.help).toContain('$1.2')
      expect(pricedModel.help).toContain(locale === 'zh-CN' ? '每百万 token' : 'per 1M tokens')
      expect(pricedModel.help).not.toMatch(/[{}]/)

      const unconfiguredDevModel = buildVelarDevManagedModelOptions(
        DevManagedModel,
        (key, params) => translateMessage(locale, key, params)
      ).find((model) => model.value === DevManagedModel.models[1]!.id)!
      expect(unconfiguredDevModel.disabled).toBeTrue()
      expect(unconfiguredDevModel.description).toBe(
        translateMessage(locale, 'chat.modelTierNotConfigured')
      )
      expect(unconfiguredDevModel.description).not.toBe('chat.modelTierNotConfigured')
      expect(unconfiguredDevModel.description).not.toContain('OpenRouter')
      expect(unconfiguredDevModel.description).not.toContain('VelarOS')
    }
  })

  test('shows only the saved model as disabled without authorization', () => {
    const config: ChatConfig = {
      provider: 'velaros',
      model: 'velaros/auto',
    }
    const providers = buildAvailableProviderModelOptions({
      config,
      providerRuntimeConfigs: [],
      selectedProvider: 'velaros',
      selectedModel: 'velaros/embedding',
      t: translate,
    })

    expect(providers.find((provider) => provider.value === 'velaros')?.models).toEqual([
      { value: 'velaros/embedding', label: 'velaros/embedding', disabled: true },
    ])
  })

  test('shows Velar Dev only from the authorized dynamic Cloud catalog', () => {
    expect(buildVelarDevManagedModelOptions(DevManagedModel, translate)).toEqual([
      {
        value: 'velar-dev/Z3B0LTUuNi1zb2w',
        label: 'GPT-5.6 Sol',
        disabled: false,
        description: 'openai',
      },
      {
        value: 'velar-dev/Z3B0LWltYWdlLTE',
        label: 'GPT Image 1',
        disabled: true,
        description: 'chat.modelTierNotConfigured',
      },
    ])
    expect(getCloudManagedModelSelectionValue(DevManagedModel)).toBe('velar-dev/Z3B0LTUuNi1zb2w')

    const config: ChatConfig = {
      provider: 'openrouter',
      model: '',
    }
    const authorized = buildAvailableProviderModelOptions({
      config,
      providerRuntimeConfigs: [],
      selectedProvider: null,
      selectedModel: '',
      managedModels: [DevManagedModel],
      t: translate,
    })
    expect(authorized.find((provider) => provider.value === 'velar-dev')).toMatchObject({
      label: 'VelarOS-Dev',
      defaultModel: 'velar-dev/Z3B0LTUuNi1zb2w',
    })

    const unauthorized = buildAvailableProviderModelOptions({
      config,
      providerRuntimeConfigs: [],
      selectedProvider: null,
      selectedModel: '',
      managedModels: [ManagedModel],
      t: translate,
    })
    expect(unauthorized.some((provider) => provider.value === 'velar-dev')).toBeFalse()
  })

  test('offers only concrete gateway models and keeps a saved auto value disabled', () => {
    const values = new Map<string, string>()
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: {
          getItem: (key: string): string | null => values.get(key) ?? null,
          setItem: (key: string, value: string): void => {
            values.set(key, value)
          },
        },
      },
    })
    const config: ChatConfig = {
      provider: 'openai-compatible-gateway',
      model: 'auto',
    }
    rememberProviderValidation(
      getProviderValidationSignature(config.provider, 'test-key', 'https://gateway.example/v1'),
      'valid',
      null
    )
    const providerRuntimeConfigs = [
      {
        provider: 'openai-compatible-gateway' as const,
        enabled: true,
        apiKey: 'test-key',
        baseURL: 'https://gateway.example/v1',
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

    const gateway = providers.find((provider) => provider.value === 'openai-compatible-gateway')
    expect(gateway?.defaultModel).toBe('gpt-5.6-sol')
    expect(gateway?.models).toEqual([
      { value: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', disabled: false },
      { value: 'auto', label: 'auto', disabled: true },
    ])
  })

  test('keeps the enabled Dev catalog independent of a disabled production service', () => {
    const providers = buildAvailableProviderModelOptions({
      config: {
        provider: 'velar-dev',
        model: DevManagedModel.defaultModel!,
      },
      providerRuntimeConfigs: [],
      selectedProvider: null,
      selectedModel: '',
      managedModels: [
        { ...ManagedModel, enabled: false, unavailableReason: 'disabled', models: [] },
        DevManagedModel,
      ],
      t: translate,
    })

    expect(providers.some((provider) => provider.value === 'velaros')).toBeFalse()
    expect(providers.find((provider) => provider.value === 'velar-dev')).toMatchObject({
      label: 'VelarOS-Dev',
      defaultModel: DevManagedModel.defaultModel,
      models: [{ value: DevManagedModel.models[0].id, label: 'GPT-5.6 Sol', disabled: false }],
    })
  })
})
