import '../../shared/extensions'

import { describe, expect, it } from 'vitest'

import type { AgentProviderRuntimeConfig, ChatConfig } from '@velaros/core/types'

import { buildAvailableProviderModelOptions } from '../src/utils/model/modelOptions.utils'

const config: ChatConfig = {
  provider: 'velar',
  apiKey: 'velar-managed',
  baseURL: '',
  model: 'velar/auto',
  systemPromptAppend: '',
}

const providerRuntimeConfigs: AgentProviderRuntimeConfig[] = [
  {
    provider: 'velar',
    enabled: true,
    apiKey: 'velar-managed',
    baseURL: '',
    defaultModel: 'velar/auto',
  },
]

describe('Velar managed model availability', () => {
  it('keeps disabled aliases visible but marks them as non-selectable', () => {
    const providers = buildAvailableProviderModelOptions({
      config,
      providerRuntimeConfigs,
      selectedProvider: 'velar',
      selectedModel: 'velar/auto',
      managedModel: {
        enabled: true,
        providerId: 'velar',
        displayName: 'Velar',
        managed: true,
        protocol: 'openai-chat-completions',
        endpointPath: '/v1/model',
        defaultModel: 'velar/auto',
        models: [
          {
            id: 'velar/auto',
            label: 'Velar Auto',
            task: 'auto',
            enabled: false,
          },
          {
            id: 'velar/coding',
            label: 'Velar Code',
            task: 'coding',
            enabled: true,
          },
          {
            id: 'velar/embedding',
            label: 'Velar Embedding',
            task: 'embedding',
            enabled: true,
          },
        ],
      },
      t: (key) => key,
    })

    const velar = providers.find((provider) => provider.value === 'velar')
    expect(velar?.models).toEqual([
      {
        value: 'velar/auto',
        label: 'Velar Auto',
        disabled: true,
        description: 'chat.modelDisabledByAdministrator',
      },
      {
        value: 'velar/coding',
        label: 'Velar Code',
        disabled: false,
        description: undefined,
      },
    ])
  })
})
