import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import type { ChatProviderId, ProviderScriptManifest } from '@velaros-ai/velaros/model'
import { createModelRuntimeComposition, type ModelTurnRequest } from '@velaros-ai/velaros/model'

import { createConversationConfiguration } from '../../../../src/main/application/runtime/ConversationConfiguration'
import { ModelService } from '../../../../src/main/application/services/ModelService'
import {
  buildDesktopProviderCatalogRequests,
  listDesktopModelProviderPresets,
} from '../../../../src/shared/DesktopModelCatalog'
import { createConfigNormalizer } from '../../../../src/main/application/services/ConfigNormalizer'
import { createConfigService } from '../../../../src/main/application/services/ConfigService'
import { createConfigStore } from '../../../../src/main/application/state/ConfigStore'
import { createExecutionChatConfigResolver } from '../../../../src/main/domain/rules/ModelExecutionChatConfig'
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

  public watchExternalChanges(): () => void {
    return () => undefined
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

void test('one auxiliary model is normalized for every background task', () => {
  const normalizer = createConfigNormalizer(createTestModelProviderCollection())
  const normalized = normalizer.normalizeStore({
    system: { auxiliaryModel: { provider: 'openai', model: ' small ' } },
  })
  assert.deepEqual(normalized.system.auxiliaryModel, {
    provider: 'openai',
    model: 'small',
    reasoningLevel: 'auto',
    enabled: true,
    nextSuggestions: true,
    skillCapture: true,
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
    memory: { ...service.systemConfig.memory, userProvider: 'mem0' },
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
    changes.push(`${previous.memory.userProvider}:${next.memory.userProvider}`)
  })
  assert.doesNotThrow(() => {
    service.systemConfig = {
      ...service.systemConfig,
      memory: { ...service.systemConfig.memory, userProvider: 'mem0' },
    }
  })
  assert.deepEqual(changes, ['local:mem0'])
  assert.equal(store.value.system.memory.userProvider, 'mem0')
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

void test('gateway requests use the selected protocol and expose its refusal without sending another request', async (t) => {
  const chat = { provider: 'openai-compatible-gateway', model: 'gpt-5.5' } as const
  const baseURL = 'https://gateway.invalid/v1'
  const apiKey = 'test-key'
  const responsesError = 'This account only allows Codex official clients'
  const routes: string[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init)
    assert.equal(request.headers.get('authorization'), 'Bearer test-key')
    assert.doesNotMatch(request.headers.get('user-agent') ?? '', /^codex-tui\//i)
    if (request.method === 'GET') return Response.json({ data: [{ id: chat.model }] })
    const path = new URL(request.url).pathname
    routes.push(path)
    if (path === '/v1/responses') {
      const refusal = JSON.stringify({
        error: { message: responsesError, type: 'forbidden_error' },
      })
      return new Response(
        `${refusal}event: response.failed\ndata: {"error":{"message":"fixture stream error"}}\n\n`,
        { status: 403, headers: { 'content-type': 'application/json' } }
      )
    }
    return Response.json({ error: { message: 'Forbidden' } }, { status: 403 })
  }
  const gateway = createModelRuntimeComposition({
    environment: {},
    providerScripts: { configPaths: [] },
    fetch,
  })
  const root = mkdtempSync(join(tmpdir(), 'velaros-gateway-selection-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const storeOptions = {
    filePath: join(root, 'settings.json'),
    normalizer: createConfigNormalizer(gateway.providerCollection),
  }
  const store = createConfigStore(storeOptions)
  const defaults = store.store
  const stored = {
    ...defaults,
    chat,
    system: {
      ...defaults.system,
      openAIGatewayPreference: {
        provider: 'openai-responses',
        connectionHash: createHash('sha256')
          .update(JSON.stringify([baseURL, apiKey]))
          .digest('hex'),
      },
      providerRuntimeConfigs: defaults.system.providerRuntimeConfigs.map((config) =>
        config.provider === chat.provider || config.provider === 'openai-responses'
          ? { ...config, baseURL, apiKey }
          : config
      ),
    },
  }
  writeFileSync(storeOptions.filePath, JSON.stringify(stored))
  const service = createConfigService(store, gateway.providerCollection)
  const configuration = createConversationConfiguration({
    read: () => ({ chat: service.chatConfig, system: service.systemConfig }),
    selectModel: createExecutionChatConfigResolver(gateway.providerCollection),
    modelResolver: gateway.agentModelResolver,
  })
  const signal = new AbortController().signal
  const request: ModelTurnRequest = {
    instructions: 'fixture',
    materials: [],
    response: { type: 'text' },
    mode: 'work',
    outputTokens: 100,
  }
  for (const provider of [chat.provider, 'openai-responses'] as const) {
    const selection = { provider, baseURL, apiKey }
    const catalog = gateway.providerModelCatalogService
    assert.equal((await catalog.validateProviderRuntime(selection)).ok, true)
    assert.equal((await catalog.listProviderModels(selection)).models[0]?.id, chat.model)
    const configured = await configuration.configure(
      {
        provider,
        model: chat.model,
        sessionId: 'gateway-session',
        requireExactModel: true,
        message: { role: 'user', textBlocks: ['test'], toolCalls: [] },
      },
      signal
    )
    assert.equal(configured.provider, provider)
    assert('model' in configured)
    const events = await Array.fromAsync(configured.model.stream(request, signal))
    assert.deepEqual(events.at(-1), {
      type: 'error',
      code: 'provider',
      message: provider === chat.provider ? 'Forbidden' : responsesError,
      httpStatus: 403,
    })
  }
  assert.deepEqual(routes, ['/v1/chat/completions', '/v1/responses'])
  assert.deepEqual(store.store.chat, chat)
  assert.ok(!Object.hasOwn(store.store.system, 'openAIGatewayPreference'))
})

void test('named connections retain distinct credentials and route the same model after reopening', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'velaros-connections-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const primary = 'openai-compatible-gateway'
  const secondary =
    'openai-compatible-gateway:ff65a1ff-e3bf-4dfc-9d6a-e789c5f5a6a0' as ChatProviderId
  const posts: string[] = []
  const composition = createModelRuntimeComposition({
    environment: {},
    providerScripts: { configPaths: [] },
    fetch: async (input, init) => {
      const request = new Request(input, init)
      const host = new URL(request.url).hostname
      assert.equal(request.headers.get('authorization'), 'Bearer key-' + host)
      if (request.method === 'GET') return Response.json({ data: [{ id: 'shared' }] })
      posts.push(host)
      assert.equal(((await request.json()) as { model: string }).model, 'shared')
      return Response.json({ error: { message: 'Forbidden' } }, { status: 403 })
    },
  })
  const providers = composition.providerCollection
  const options = {
    filePath: join(root, 'settings.json'),
    normalizer: createConfigNormalizer(providers),
  }
  const service = createConfigService(createConfigStore(options), providers)
  const pair = (provider: ChatProviderId, host: string) => ({
    provider,
    displayName: host,
    baseURL: 'https://' + host + '/v1',
    apiKey: 'key-' + host,
    defaultModel: 'shared',
    enabled: true,
  })
  service.systemConfig = {
    ...service.systemConfig,
    providerRuntimeConfigs: [pair(primary, 'a.invalid'), pair(secondary, 'b.invalid')],
  }
  service.chatConfig = { provider: secondary, model: 'shared' }
  const current = createConfigService(createConfigStore(options), providers)
  const rows = current.systemConfig.providerRuntimeConfigs
  assert.equal(current.chatConfig.provider, secondary)
  assert.equal(
    listDesktopModelProviderPresets(rows).find((row) => row.id === secondary)?.label,
    'b.invalid'
  )
  const catalog = new ModelService({
    websiteOrigin: 'https://test.invalid',
    providerCollection: providers,
    providerModelCatalogService: composition.providerModelCatalogService,
  })
  const configuration = createConversationConfiguration({
    read: () => ({ chat: current.chatConfig, system: current.systemConfig }),
    selectModel: createExecutionChatConfigResolver(providers),
    modelResolver: composition.agentModelResolver,
  })
  const signal = new AbortController().signal
  const run = (provider: ChatProviderId) =>
    configuration.configure(
      {
        sessionId: 'session',
        provider,
        model: 'shared',
        requireExactModel: true,
        message: { role: 'user', textBlocks: ['test'], toolCalls: [] },
      },
      signal
    )
  for (const request of buildDesktopProviderCatalogRequests(rows).filter(
    (row) => row.provider === primary || row.provider === secondary
  )) {
    const result = await catalog.listProviderModels(request)
    assert.equal(result.provider, request.provider)
    assert.equal(result.models[0]?.id, 'shared')
    const configured = await run(request.provider)
    assert.equal(configured.provider, request.provider)
    assert('model' in configured)
    await Array.fromAsync(
      configured.model.stream(
        {
          instructions: 'test',
          materials: [],
          response: { type: 'text' },
          mode: 'work',
          outputTokens: 100,
        },
        signal
      )
    )
  }
  assert.deepEqual(posts, ['a.invalid', 'b.invalid'])
  current.systemConfig = {
    ...current.systemConfig,
    providerRuntimeConfigs: rows.filter((row) => row.provider !== secondary),
  }
  await assert.rejects(run(secondary), { code: 'VALIDATION' })
})

void test('settings file edits survive atomic replacement and reach the live service', {
  timeout: 5000,
}, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'velaros-live-settings-'))
  const filePath = join(directory, 'settings.json')
  const providers = createTestModelProviderCollection()
  const normalizer = createConfigNormalizer(providers)
  const store = createConfigStore({ filePath, normalizer })
  store.writeStore(normalizer.defaultStore)
  const service = createConfigService(store, providers)
  const previous = service.chatConfig
  const changed = Promise.withResolvers<string>()
  const stop = service.watchExternalChanges((key) => changed.resolve(key))
  t.after(() => {
    stop()
    rmSync(directory, { recursive: true, force: true })
  })
  const saved = store.store
  writeFileSync(filePath, '{')
  assert.deepEqual(service.chatConfig, previous)
  assert.throws(() => {
    service.chatConfig = previous
  })
  assert.equal(readFileSync(filePath, 'utf8'), '{')
  const provider = 'openai-compatible-gateway:team' as ChatProviderId
  const chat = { provider, model: 'test-model' }
  const connection = {
    provider,
    displayName: 'Team',
    baseURL: 'https://example.invalid/v1',
    apiKey: 'test-key',
    enabled: true,
    defaultModel: chat.model,
  }
  writeFileSync(
    filePath + '.new',
    JSON.stringify({
      ...saved,
      chat,
      system: {
        ...saved.system,
        providerRuntimeConfigs: [...saved.system.providerRuntimeConfigs, connection],
      },
    })
  )
  renameSync(filePath + '.new', filePath)
  assert.equal(await changed.promise, 'chat')
  assert.throws(() => service.setConfigByKeyPublic('system', saved.system, saved.system), {
    code: 'CONFLICT',
  })
  assert.deepEqual(service.chatConfig, chat)
  const preset = listDesktopModelProviderPresets(service.systemConfig.providerRuntimeConfigs).find(
    (row) => row.id === provider
  )
  assert.equal(preset?.label, 'Team')
  service.chatConfig = { ...chat, model: 'saved-in-desktop' }
  assert.equal(JSON.parse(readFileSync(filePath, 'utf8')).chat.model, 'saved-in-desktop')
  assert.deepEqual(createConfigStore({ filePath, normalizer }).store.chat, service.chatConfig)
})
