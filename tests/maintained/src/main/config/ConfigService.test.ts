import type { ChatProviderId, ProviderScriptManifest } from '@velaros-ai/model-runtime'
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { DefaultChatConfig } from '../../../../../apps/desktop/src/shared/constants/config'

import {
  ConfigNormalizer,
  type ConfigStoreShape,
} from '../../../../../apps/desktop/src/main/config/Normalizer'
import { ConfigService } from '../../../../../apps/desktop/src/main/config/Service'
import { createTestModelProviderCollection } from '../model/modelProviderFixture'

class MemoryConfigStore {
  public value: ConfigStoreShape

  constructor(value: ConfigStoreShape) {
    this.value = structuredClone(value)
  }

  public get store(): ConfigStoreShape {
    return structuredClone(this.value)
  }

  public writeStore(value: ConfigStoreShape): void {
    this.value = structuredClone(value)
  }
}

const InjectedProviderId = 'fixture-provider' as ChatProviderId
const InjectedProviderManifest: ProviderScriptManifest = {
  id: InjectedProviderId,
  label: 'Fixture Provider',
  description: 'Test-only injected provider.',
  defaultBaseURL: 'https://example.invalid/v1',
  defaultApiKey: 'fixture-managed',
  apiKeyOptional: true,
  baseURLConfigurable: false,
  enabledByDefault: true,
  defaultModel: 'automatic',
  models: [{ id: 'automatic', label: 'Automatic', contextWindow: 128_000 }],
}

function createInjectedProviderStore(): {
  store: MemoryConfigStore
  modelProviders: ReturnType<typeof createTestModelProviderCollection>
} {
  const modelProviders = createTestModelProviderCollection([InjectedProviderManifest])
  const defaults = new ConfigNormalizer(modelProviders).defaultStore
  const injectedProvider = modelProviders.requireOperationalManifest(InjectedProviderId)
  return {
    modelProviders,
    store: new MemoryConfigStore({
      ...defaults,
      chat: {
        ...defaults.chat,
        provider: InjectedProviderId,
        apiKey: injectedProvider.defaultApiKey ?? '',
        baseURL: injectedProvider.defaultBaseURL,
        model: modelProviders.requireCatalog(InjectedProviderId).defaultModel,
      },
      system: {
        ...defaults.system,
        providerRuntimeConfigs: defaults.system.providerRuntimeConfigs.map((runtimeConfig) =>
          runtimeConfig.provider === InjectedProviderId
            ? { ...runtimeConfig, enabled: true }
            : runtimeConfig
        ),
      },
    }),
  }
}

void describe('ConfigService provider-script availability', () => {
  void test('disables an unavailable injected provider without erasing the pending chat choice', () => {
    const { store, modelProviders } = createInjectedProviderStore()

    new ConfigService(store, modelProviders, { isProviderScriptAvailable: () => false })

    assert.equal(store.value.chat.provider, InjectedProviderId)
    assert.equal(store.value.chat.model, InjectedProviderManifest.defaultModel)
    assert.equal(
      store.value.system.providerRuntimeConfigs.find(
        ({ provider }) => provider === InjectedProviderId
      )?.enabled,
      false
    )
    assert.equal(
      store.value.system.providerRuntimeConfigs.find(({ provider }) => provider === 'velar')
        ?.enabled,
      true
    )
  })

  void test('keeps a provider available when its provider script is injected', () => {
    const { store, modelProviders } = createInjectedProviderStore()

    new ConfigService(store, modelProviders, {
      isProviderScriptAvailable: (provider) => provider === InjectedProviderId,
    })

    assert.equal(store.value.chat.provider, InjectedProviderId)
    assert.equal(
      store.value.system.providerRuntimeConfigs.find(
        ({ provider }) => provider === InjectedProviderId
      )?.enabled,
      true
    )
  })

  void test('selects an installed provider script as the persisted chat default', () => {
    const { store, modelProviders } = createInjectedProviderStore()
    store.value.chat = structuredClone(DefaultChatConfig)
    const service = new ConfigService(store, modelProviders, {
      isProviderScriptAvailable: (provider) => provider === InjectedProviderId,
    })

    service.selectChatProviderDefault(InjectedProviderId)

    assert.deepEqual(store.value.chat, {
      ...DefaultChatConfig,
      provider: InjectedProviderId,
      apiKey: InjectedProviderManifest.defaultApiKey ?? '',
      baseURL: InjectedProviderManifest.defaultBaseURL,
      model: InjectedProviderManifest.defaultModel,
    })
  })
})

void describe('ConfigNormalizer web workspace sub-agent model', () => {
  void test('defaults website dispatch_agent to Auto', () => {
    const normalizer = new ConfigNormalizer(createTestModelProviderCollection())
    const normalized = normalizer.normalizeStore({})

    assert.deepEqual(normalized.system.auxiliaryModels.webAgentDispatch, {
      provider: 'chat-config',
      model: '',
    })
  })

  void test('preserves an explicit provider and model selection', () => {
    const normalizer = new ConfigNormalizer(createTestModelProviderCollection())
    const normalized = normalizer.normalizeStore({
      system: {
        auxiliaryModels: {
          webAgentDispatch: {
            provider: 'openai',
            model: 'gpt-5.5',
          },
        },
      },
    })

    assert.deepEqual(normalized.system.auxiliaryModels.webAgentDispatch, {
      provider: 'openai',
      model: 'gpt-5.5',
    })
  })
})
