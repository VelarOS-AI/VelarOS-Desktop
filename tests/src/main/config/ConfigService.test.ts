import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import type { ChatProviderId, ProviderScriptManifest } from '@velaros-ai/velaros/model'
import { createModelRuntimeComposition, type ModelTurnRequest } from '@velaros-ai/velaros/model'

import { createConversationConfiguration } from '../../../../src/main/application/runtime/ConversationConfiguration'
import { createConfigNormalizer } from '../../../../src/main/application/services/ConfigNormalizer'
import { createConfigService } from '../../../../src/main/application/services/ConfigService'
import { createConfigStore } from '../../../../src/main/application/state/ConfigStore'
import { createExecutionChatConfigResolver } from '../../../../src/main/domain/rules/ModelExecutionChatConfig'
import { planOpenAIGatewaySelection } from '../../../../src/main/domain/rules/OpenAIGatewaySelection'
import type { ConfigStoreShape } from '../../../../src/main/domain/types/ConfigTypes'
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
  const defaults = createConfigNormalizer(modelProviders).defaultStore
  return {
    modelProviders,
    store: new MemoryConfigStore({
      ...defaults,
      chat: {
        ...defaults.chat,
        provider: InjectedProviderId,
        model: InjectedProviderManifest.defaultModel,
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

void describe('ConfigServiceApi provider-script availability', () => {
  void test('disables an unavailable injected provider without erasing the pending chat choice', () => {
    const { store, modelProviders } = createInjectedProviderStore()

    createConfigService(store, modelProviders, { isProviderScriptAvailable: () => false })

    assert.equal(store.value.chat.provider, InjectedProviderId)
    assert.equal(store.value.chat.model, InjectedProviderManifest.defaultModel)
    assert.equal(
      store.value.system.providerRuntimeConfigs.find(
        ({ provider }) => provider === InjectedProviderId
      )?.enabled,
      false
    )
    assert.equal(
      store.value.system.providerRuntimeConfigs.find(({ provider }) => provider === 'velaros')
        ?.enabled,
      true
    )
  })

  void test('keeps a provider available when its provider script is injected', () => {
    const { store, modelProviders } = createInjectedProviderStore()

    createConfigService(store, modelProviders, {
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

void describe('ConfigNormalizerApi auxiliary models', () => {
  void test('defaults next-step suggestions to disabled with the current chat model', () => {
    const normalizer = createConfigNormalizer(createTestModelProviderCollection())
    const normalized = normalizer.normalizeStore({})

    assert.deepEqual(normalized.system.auxiliaryModels.chatSuggestions, {
      provider: '',
      model: '',
      enabled: false,
    })
  })

  void test('preserves an explicit provider and model selection', () => {
    const normalizer = createConfigNormalizer(createTestModelProviderCollection())
    const normalized = normalizer.normalizeStore({
      system: {
        auxiliaryModels: {
          chatSuggestions: {
            provider: 'openai',
            model: 'gpt-5.5',
          },
        },
      },
    })

    assert.deepEqual(normalized.system.auxiliaryModels.chatSuggestions, {
      provider: 'openai',
      model: 'gpt-5.5',
      enabled: false,
    })
  })
})

void test('provider registration pending at startup retains its runtime configuration', () => {
  const { store } = createInjectedProviderStore()
  const expected = structuredClone(
    store.value.system.providerRuntimeConfigs.find(
      ({ provider }) => provider === InjectedProviderId
    )
  )
  const providers = createTestModelProviderCollection()
  createConfigService(store, providers)
  assert.equal(store.value.chat.provider, InjectedProviderId)
  assert.deepEqual(
    store.value.system.providerRuntimeConfigs.find(
      ({ provider }) => provider === InjectedProviderId
    ),
    expected
  )
})

void test('normalizing disk writes cannot re-enable a selected but unavailable provider script', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velaros-provider-settings-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const initial = createInjectedProviderStore()
  const store = createConfigStore({
    filePath: join(directory, 'settings.json'),
    normalizer: createConfigNormalizer(initial.modelProviders),
  })
  store.writeStore(initial.store.value)
  const service = createConfigService(store, initial.modelProviders, {
    isProviderScriptAvailable: () => false,
  })
  assert.equal(service.chatConfig.provider, InjectedProviderId)
  assert.equal(
    service.systemConfig.providerRuntimeConfigs.find(
      ({ provider }) => provider === InjectedProviderId
    )?.enabled,
    false
  )
  service.systemConfig = {
    ...service.systemConfig,
    memory: { ...service.systemConfig.memory, enabled: false },
  }
  assert.equal(
    store.store.system.providerRuntimeConfigs.find(
      ({ provider }) => provider === InjectedProviderId
    )?.enabled,
    false
  )
})

void test('public configuration writes return the normalized value persisted by Main', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velaros-config-receipt-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const { modelProviders } = createInjectedProviderStore()
  const normalizer = createConfigNormalizer(modelProviders)
  const filePath = join(directory, 'settings.json')
  const store = createConfigStore({ filePath, normalizer })
  const service = createConfigService(store, modelProviders, {
    isProviderScriptAvailable: () => false,
  })
  const submitted = service.systemConfig
  submitted.providerRuntimeConfigs = submitted.providerRuntimeConfigs.map((runtime) =>
    runtime.provider === InjectedProviderId ? { ...runtime, enabled: true } : runtime
  )
  submitted.advancedRuntime.systemNotificationsEnabled = true
  submitted.advancedRuntime.systemNotificationsPermissionStatus = 'denied'

  const actual = service.setConfigByKeyPublic('system', submitted)
  assert.notDeepEqual(actual, submitted)
  assert.deepEqual(actual, service.systemConfig)
  assert.equal(service.systemConfig.advancedRuntime.systemNotificationsEnabled, false)
  assert.equal(
    service.systemConfig.providerRuntimeConfigs.find(
      ({ provider }) => provider === InjectedProviderId
    )?.enabled,
    false
  )
  const reopened = createConfigStore({ filePath, normalizer })
  assert.deepEqual(actual, reopened.store.system)
  const enabled = service.systemConfig
  enabled.advancedRuntime.systemNotificationsPermissionStatus = 'granted'
  enabled.advancedRuntime.systemNotificationsEnabled = true
  service.setConfigByKeyPublic('system', enabled)
  assert.equal(service.systemConfig.advancedRuntime.systemNotificationsEnabled, true)

  const browser = { ...service.browserConfig, searchEngine: 'google' as const }
  assert.deepEqual(service.setConfigByKeyPublic('browser', browser), browser)
  const chat = { provider: 'openai' as const, model: 'gpt-5.5' }
  assert.deepEqual(service.setConfigByKeyPublic('chat', chat), service.chatConfig)
})

void test('one broken settings subscriber does not prevent the next subscriber from updating', async () => {
  const { store, modelProviders } = createInjectedProviderStore()
  const service = createConfigService(store, modelProviders)
  service.onSystemConfigChanged(() => {
    throw new Error('subscriber failed')
  })
  const changes: string[] = []
  service.onSystemConfigChanged((previous, next) => {
    changes.push(`${previous.memory.enabled}:${next.memory.enabled}`)
  })
  assert.doesNotThrow(() => {
    service.systemConfig = {
      ...service.systemConfig,
      memory: { ...service.systemConfig.memory, enabled: false },
    }
  })
  assert.deepEqual(changes, ['true:false'])
  assert.equal(store.value.system.memory.enabled, false)
  assert.throws(() => service.getConfigByKeyPublic('__proto__'))
})

void test('tool protocol choices persist while old configuration follows the runtime default', () => {
  const { store, modelProviders } = createInjectedProviderStore()
  const normalizer = createConfigNormalizer(modelProviders)
  assert.equal(normalizer.defaultStore.system.advancedRuntime.toolProtocol, 'auto')
  for (const toolProtocol of ['text', 'tools', 'auto'] as const) {
    store.value.system.advancedRuntime.toolProtocol = toolProtocol
    createConfigService(store, modelProviders)
    assert.equal(store.value.system.advancedRuntime.toolProtocol, toolProtocol)
  }
})

void test('a successful gateway switch updates saved settings and sends the next pinned request directly', async (t) => {
  const provider = 'openai-compatible-gateway'
  const alternate = 'openai-responses'
  const chat = { provider, model: 'gpt-5.5' } as const
  const baseURL = 'https://gateway.invalid/v1'
  const apiKey = 'test-key'
  const routes: string[] = []
  const gateway = createModelRuntimeComposition({
    environment: {},
    providerScripts: { configPaths: [] },
    fetch: async (input, init) => {
      const request = new Request(input, init)
      assert.equal(request.headers.get('authorization'), 'Bearer test-key')
      if (request.method === 'GET') return Response.json({ data: [{ id: chat.model }] })
      routes.push(request.url)
      if (request.url === `${baseURL}/chat/completions`)
        return Response.json({ error: { message: 'Forbidden' } }, { status: 403 })
      assert.equal(request.url, `${baseURL}/responses`)
      const message = { type: 'message', id: 'message-1', phase: 'final_answer' }
      const events = [
        {
          type: 'response.created',
          response: { id: 'response-1', created_at: 1, model: chat.model },
        },
        { type: 'response.output_item.added', output_index: 0, item: message },
        { type: 'response.output_text.delta', item_id: message.id, delta: 'OK' },
        { type: 'response.output_item.done', output_index: 0, item: message },
        { type: 'response.completed', response: { usage: { input_tokens: 5, output_tokens: 1 } } },
      ]
      return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
        headers: { 'content-type': 'text/event-stream' },
      })
    },
  })
  const root = mkdtempSync(join(tmpdir(), 'velaros-gateway-preference-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const storeOptions = {
    filePath: join(root, 'settings.json'),
    normalizer: createConfigNormalizer(gateway.providerCollection),
  }
  const store = createConfigStore(storeOptions)
  const defaults = store.store
  store.writeStore({
    ...defaults,
    chat,
    system: {
      ...defaults.system,
      providerRuntimeConfigs: defaults.system.providerRuntimeConfigs.map((config) =>
        config.provider === provider ? { ...config, baseURL, apiKey } : config
      ),
    },
  })
  const service = createConfigService(store, gateway.providerCollection)
  const configuration = createConversationConfiguration({
    read: () => ({ chat: service.chatConfig, system: service.systemConfig }),
    selectModel: createExecutionChatConfigResolver(gateway.providerCollection),
    modelResolver: gateway.agentModelResolver,
    onGatewaySwitch: (attempt, expected) => {
      assert.equal(service.rememberOpenAIGatewaySwitch(attempt, expected), true)
    },
  })
  const signal = new AbortController().signal
  const input = {
    ...chat,
    sessionId: 'gateway-session',
    requireExactModel: true,
    message: { role: 'user' as const, textBlocks: ['test'], toolCalls: [] },
  }
  const request: ModelTurnRequest = {
    instructions: 'fixture',
    materials: [],
    response: { type: 'text' },
    mode: 'work',
    outputTokens: 100,
  }
  for (const expected of [
    [`${baseURL}/chat/completions`, `${baseURL}/responses`],
    [`${baseURL}/responses`],
  ]) {
    routes.length = 0
    const configured = await configuration.configure(input, signal)
    assert('model' in configured)
    const events = await Array.fromAsync(configured.model.stream(request, signal))
    assert.deepEqual(events.at(-1), { type: 'finish', reason: 'stop' })
    assert.deepEqual(routes, expected)
  }
  const reopened = createConfigService(createConfigStore(storeOptions), gateway.providerCollection)
  assert.deepEqual(reopened.chatConfig, { ...chat, provider: alternate })
  assert.equal(planOpenAIGatewaySelection(reopened.systemConfig, provider).provider, alternate)
  reopened.systemConfig = {
    ...reopened.systemConfig,
    providerRuntimeConfigs: reopened.systemConfig.providerRuntimeConfigs.map((config) =>
      config.provider === alternate ? { ...config, baseURL: 'https://other.invalid/v1' } : config
    ),
  }
  assert.deepEqual(planOpenAIGatewaySelection(reopened.systemConfig, provider), { provider })
})
