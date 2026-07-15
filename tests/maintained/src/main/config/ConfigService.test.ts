import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'

import {
  DefaultChatConfig,
  getModelProviderManifest,
  registerProviderScriptManifests,
} from '@velaros/core/constants/chat'
import type { ChatProviderId, ProviderScriptManifest } from '@velaros/core/types'

import { ConfigNormalizer, type ConfigStoreShape } from '../../../../../src/main/config/Normalizer'
import { ConfigService } from '../../../../../src/main/config/Service'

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

function createInjectedProviderStore(): MemoryConfigStore {
  registerProviderScriptManifests([InjectedProviderManifest])
  const defaults = new ConfigNormalizer().defaultStore
  const injectedProvider = getModelProviderManifest(InjectedProviderId)
  return new MemoryConfigStore({
    ...defaults,
    chat: {
      ...defaults.chat,
      provider: InjectedProviderId,
      apiKey: injectedProvider.defaultApiKey ?? '',
      baseURL: injectedProvider.defaultBaseURL,
      model: injectedProvider.defaultModel,
    },
    system: {
      ...defaults.system,
      providerRuntimeConfigs: defaults.system.providerRuntimeConfigs.map((runtimeConfig) =>
        runtimeConfig.provider === InjectedProviderId
          ? { ...runtimeConfig, enabled: true }
          : runtimeConfig
      ),
    },
  })
}

void describe('ConfigService provider-script availability', () => {
  afterEach(() => registerProviderScriptManifests([]))

  void test('disables an unavailable injected provider and migrates chat to Velar', () => {
    const store = createInjectedProviderStore()

    new ConfigService(store, { isProviderScriptAvailable: () => false })

    assert.equal(store.value.chat.provider, DefaultChatConfig.provider)
    assert.equal(store.value.chat.model, DefaultChatConfig.model)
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
    const store = createInjectedProviderStore()

    new ConfigService(store, {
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
})
