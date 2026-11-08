import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'

import { createConfigNormalizer } from '../../../../src/main/application/services/ConfigNormalizer'
import { createConfigService } from '../../../../src/main/application/services/ConfigService'
import { createConfigStore } from '../../../../src/main/application/state/ConfigStore'
import { createTestModelProviderCollection } from '../model/modelProviderFixture'

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'velaros-config-store-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const filePath = join(directory, 'settings.json')
  const normalizer = createConfigNormalizer(createTestModelProviderCollection())
  let writable = true
  const store = createConfigStore({ filePath, normalizer, isWritable: () => writable })
  return {
    directory,
    filePath,
    normalizer,
    store,
    read: () => JSON.parse(readFileSync(filePath, 'utf8')),
    lock: () => {
      writable = false
    },
    backups: () => readdirSync(directory).filter((file) => file.includes('.bak.')),
  }
}

void test('configuration uses real files, atomic snapshots and private file permissions', (t) => {
  const f = fixture(t)
  const first = f.store.store
  first.system.auxiliaryModels.thinkingTranslation.model = 'value'
  f.store.writeStore(first)
  first.system.auxiliaryModels.thinkingTranslation.model = 'mutated elsewhere'
  assert.equal(f.store.store.system.auxiliaryModels.thinkingTranslation.model, 'value')
  const disk = f.read()
  disk.system.auxiliaryModels.thinkingTranslation.model = 'manual-edit'
  writeFileSync(f.filePath, JSON.stringify(disk))
  assert.equal(f.store.store.system.auxiliaryModels.thinkingTranslation.model, 'manual-edit')
  // Windows 用 ACL 控制访问，不支持 POSIX 的用户/组权限位。
  if (process.platform !== 'win32') assert.equal(statSync(f.filePath).mode & 0o777, 0o600)
  assert.deepEqual(readdirSync(f.directory), ['settings.json'])
})

void test('writing a normalized read never re-enters the model catalog normalization', (t) => {
  const f = fixture(t)
  let normalizations = 0
  const store = createConfigStore({
    filePath: f.filePath,
    normalizer: {
      get defaultStore() {
        return f.normalizer.defaultStore
      },
      normalizeStore: (input) => {
        normalizations += 1
        return f.normalizer.normalizeStore(input)
      },
    },
    isWritable: () => true,
  })
  assert.ok(store.store.chat.provider)
  assert.equal(normalizations, 0)
  writeFileSync(f.filePath, '{}')
  const normalized = store.store
  assert.equal(normalizations, 1)
  normalizations = 0
  store.writeStore(normalized)
  assert.equal(normalizations, 1)
  normalizations = 0
  writeFileSync(f.filePath, '{ broken')
  assert.ok(store.store.chat.provider)
  assert.equal(normalizations, 0)
  assert.ok(f.read().chat.provider)
})

void test('auxiliary switches survive disk reloads independently of model overrides and each other', (t) => {
  const f = fixture(t)
  const service = createConfigService(f.store, createTestModelProviderCollection())
  for (const task of ['thinkingTranslation', 'chatSuggestions'] as const) {
    for (const enabled of [false, true]) {
      const system = service.systemConfig
      const sibling = task === 'thinkingTranslation' ? 'chatSuggestions' : 'thinkingTranslation'
      const previousSibling = structuredClone(system.auxiliaryModels[sibling])
      system.auxiliaryModels[task] = { provider: '', model: '', enabled }
      service.systemConfig = system
      const restarted = createConfigStore({
        filePath: f.filePath,
        normalizer: f.normalizer,
        isWritable: () => true,
      })
      assert.deepEqual(restarted.store.system.auxiliaryModels[task], {
        provider: '',
        model: '',
        enabled,
      })
      assert.deepEqual(restarted.store.system.auxiliaryModels[sibling], previousSibling)
    }
  }
})

void test('provider cache capability preserves false, true and absence across disk and service updates', (t) => {
  const f = fixture(t)
  const service = createConfigService(f.store, createTestModelProviderCollection())
  for (const flag of [false, true, undefined]) {
    const system = service.systemConfig
    system.providerRuntimeConfigs = system.providerRuntimeConfigs.map((runtime) =>
      runtime.provider === 'openai' ? { ...runtime, openaiExplicitCacheBreakpoints: flag } : runtime
    )
    service.systemConfig = system
    assert.equal(
      f.store.store.system.providerRuntimeConfigs.find((r) => r.provider === 'openai')!
        .openaiExplicitCacheBreakpoints,
      flag
    )
    const restarted = createConfigStore({
      filePath: f.filePath,
      normalizer: f.normalizer,
      isWritable: () => true,
    })
    assert.equal(
      restarted.store.system.providerRuntimeConfigs.find((r) => r.provider === 'openai')!
        .openaiExplicitCacheBreakpoints,
      flag
    )
    service.chatConfig = {
      ...service.chatConfig,
      provider: 'openai',
      model: 'gpt-5',
    }
    assert.equal(
      service.systemConfig.providerRuntimeConfigs.find((r) => r.provider === 'openai')!
        .openaiExplicitCacheBreakpoints,
      flag
    )
  }
  assert.throws(() =>
    f.store.writeStore({
      ...f.store.store,
      system: {
        ...f.store.store.system,
        providerRuntimeConfigs: [{ provider: 'openai', openaiExplicitCacheBreakpoints: 'false' }],
      },
    } as never)
  )
})

void test('corrupt configuration is backed up exactly before defaults replace it', (t) => {
  const f = fixture(t)
  const damaged = '{ "chat": broken'
  writeFileSync(f.filePath, damaged)
  assert.ok(f.store.store.chat.provider)
  assert.equal(f.backups().length, 1)
  assert.equal(readFileSync(join(f.directory, f.backups()[0]), 'utf8'), damaged)
  assert.ok(f.read().chat.provider)
  f.store.store
  assert.equal(f.backups().length, 1)
})

void test('read-only configuration performs no implicit write or corruption recovery', (t) => {
  const f = fixture(t)
  f.lock()
  assert.ok(f.store.store.chat.provider)
  assert.deepEqual(readdirSync(f.directory), [])
  writeFileSync(f.filePath, '{ invalid')
  assert.ok(f.store.store.chat.provider)
  assert.throws(() => f.store.writeStore(f.normalizer.defaultStore), /does not permit/)
  assert.equal(readFileSync(f.filePath, 'utf8'), '{ invalid')
  assert.deepEqual(f.backups(), [])
})

void test('normalizer and filesystem errors leave the existing configuration intact', (t) => {
  const f = fixture(t)
  writeFileSync(f.filePath, '{}')
  const error = new Error('model catalog unavailable')
  const broken = createConfigStore({
    filePath: f.filePath,
    normalizer: {
      get defaultStore() {
        return f.normalizer.defaultStore
      },
      normalizeStore: () => {
        throw error
      },
    },
    isWritable: () => true,
  })
  assert.throws(
    () => broken.store,
    (actual) => actual === error
  )
  assert.equal(readFileSync(f.filePath, 'utf8'), '{}')
  assert.deepEqual(f.backups(), [])
  const inaccessible = createConfigStore({
    filePath: join(f.filePath, 'settings.json'),
    normalizer: f.normalizer,
    isWritable: () => true,
  })
  assert.throws(() => inaccessible.store)
  assert.equal(readFileSync(f.filePath, 'utf8'), '{}')
})

void test('invalid writes do not change disk and environment values come from explicit injection', (t) => {
  const f = fixture(t)
  const original = f.store.store
  const before = readFileSync(f.filePath, 'utf8')
  assert.throws(() => f.store.writeStore({ ...original, chat: { provider: 42 } } as never))
  assert.equal(readFileSync(f.filePath, 'utf8'), before)
  const providers = createTestModelProviderCollection()
  const key = providers.getApiKeyEnvironmentName('openai')!
  const withEnvironment = createConfigNormalizer(providers, { [key]: 'fixture-env-key' })
  const withoutEnvironment = createConfigNormalizer(providers)
  assert.equal(
    withEnvironment.defaultStore.system.providerRuntimeConfigs.find(
      (runtime) => runtime.provider === 'openai'
    )!.apiKey,
    'fixture-env-key'
  )
  assert.equal(
    withoutEnvironment.defaultStore.system.providerRuntimeConfigs.find(
      (runtime) => runtime.provider === 'openai'
    )!.apiKey,
    ''
  )
})

void test('normalization drops retired context, embedding and memory settings', () => {
  const normalizer = createConfigNormalizer(createTestModelProviderCollection())
  const result = normalizer.normalizeStore({
    system: {
      prompt: { segmentOverrides: [{ id: 'injected', text: 'never inject' }] },
      contextGovernance: { cap: 1 },
      contextSummarizer: { provider: 'custom', model: 'retired' },
      knowledgeEmbedding: { provider: 'custom', model: 'retired' },
      memoryEmbedding: { provider: 'auto', model: 'memory-model' },
      memory: { enabled: false, derivedIndexBackends: ['vector'], capture: { chat: false } },
    },
  } as never)
  for (const key of [
    'prompt',
    'contextGovernance',
    'contextSummarizer',
    'knowledgeEmbedding',
    'memoryEmbedding',
  ])
    assert.equal(Object.hasOwn(result.system, key), false)
  assert.deepEqual(result.system.memory, { enabled: false })
})

void test('settings written by an older version lose the retired items and keep the rest', (t) => {
  const f = fixture(t)
  f.store.writeStore(f.store.store)
  const written = f.read()
  writeFileSync(
    f.filePath,
    JSON.stringify({
      ...written,
      system: {
        ...written.system,
        memory: { enabled: false },
        advancedRuntime: {
          ...written.system.advancedRuntime,
          maxConcurrentSubAgents: 6,
          workspaceSandboxEnabled: true,
          permissionConfirmationMode: 'ask-every-time',
          toolProtocol: 'text',
        },
        mcpServers: [{ name: 'demo', command: 'demo-server', args: [], env: {} }],
      },
      project: {
        discovery: { scanRoots: ['/work'], maxDepth: 3, excludeNames: ['dist'] },
        git: { githubToken: 'fixture-token', privateKeyPath: '/tmp/key.pem' },
      },
    })
  )

  const store = f.store.store
  assert.deepEqual(Object.keys(store).sort(), ['browser', 'chat', 'system'])
  assert.equal(store.system.memory.enabled, false)
  assert.equal(store.system.advancedRuntime.permissionConfirmationMode, 'standard-open')
  assert.equal(store.system.advancedRuntime.toolProtocol, 'text')
  assert.equal(Object.hasOwn(store.system, 'mcpServers'), false)
  assert.equal(Object.hasOwn(store.system.advancedRuntime, 'maxConcurrentSubAgents'), false)

  // 读到与归一化结果不同的文件会当场重写：退役的项目域、MCP 声明与并发上限不再留在盘上。
  const rewritten = readFileSync(f.filePath, 'utf8')
  for (const retired of [
    'project',
    'mcpServers',
    'maxConcurrentSubAgents',
    'workspaceSandboxEnabled',
    'ask-every-time',
    'fixture-token',
  ])
    assert.equal(rewritten.includes(retired), false, retired)
  assert.equal(f.read().system.advancedRuntime.permissionConfirmationMode, 'standard-open')
})

void test('legacy provider rows and injected manifests are migrated on disk without losing usable services', (t) => {
  const f = fixture(t)
  for (const provider of ['ollama', 'lmstudio', 'airjelly']) {
    const previous = f.normalizer.defaultStore
    previous.system.providerRuntimeConfigs.find(
      (runtime) => runtime.provider === 'openai'
    )!.apiKey = 'retained-key'
    writeFileSync(
      f.filePath,
      JSON.stringify({
        ...previous,
        chat: {
          provider,
          apiKey: 'retired-key',
          baseURL: 'http://localhost:3001/v1',
          model: 'old-model',
        },
        system: {
          ...previous.system,
          providerRuntimeConfigs: [
            ...previous.system.providerRuntimeConfigs,
            {
              provider,
              enabled: true,
              apiKey: 'retired-key',
              baseURL: 'http://localhost:3001/v1',
              defaultModel: 'old-model',
              providerScript: {
                id: provider,
                label: provider,
                description: 'legacy',
                defaultBaseURL: 'http://localhost:3001/v1',
                defaultApiKey: '',
                apiKeyOptional: true,
                baseURLConfigurable: true,
                enabledByDefault: true,
                defaultModel: 'old-model',
                models: [{ id: 'old-model', label: 'Old' }],
              },
            },
          ],
          auxiliaryModels: {
            ...previous.system.auxiliaryModels,
            chatSuggestions: { provider, model: 'old-model', enabled: true },
          },
        },
      })
    )
    const migrated = f.store.store
    assert.equal(migrated.chat.provider, 'openrouter')
    assert.equal(
      migrated.system.providerRuntimeConfigs.some((runtime) => runtime.provider === provider),
      false
    )
    assert.equal(
      migrated.system.providerRuntimeConfigs.find((runtime) => runtime.provider === 'openai')!
        .apiKey,
      'retained-key'
    )
    assert.deepEqual(migrated.system.auxiliaryModels.chatSuggestions, {
      provider: '',
      model: '',
      enabled: true,
    })
    const saved = readFileSync(f.filePath, 'utf8')
    assert.equal(saved.includes('retired-key'), false)
    assert.deepEqual(f.store.store, migrated)
    assert.equal(readFileSync(f.filePath, 'utf8'), saved)
  }
})

void test('a delayed chat selection cannot overwrite updated service credentials or enabled state', (t) => {
  const f = fixture(t)
  const providers = createTestModelProviderCollection()
  const service = createConfigService(f.store, providers)
  service.chatConfig = { provider: 'openai', model: 'gpt-5' }
  const delayedSelection = service.chatConfig
  const system = service.systemConfig
  system.providerRuntimeConfigs = system.providerRuntimeConfigs.map((runtime) =>
    runtime.provider === 'openai'
      ? { ...runtime, enabled: false, apiKey: 'latest-key', baseURL: 'https://second.example/v1' }
      : runtime
  )
  service.systemConfig = system
  const expected = service.systemConfig.providerRuntimeConfigs.find(
    (runtime) => runtime.provider === 'openai'
  )!
  service.chatConfig = { ...delayedSelection, model: 'gpt-5.5' }
  assert.deepEqual(
    service.systemConfig.providerRuntimeConfigs.find((runtime) => runtime.provider === 'openai'),
    { ...expected, defaultModel: 'gpt-5.5' }
  )
  assert.deepEqual(service.chatConfig, { provider: 'openai', model: 'gpt-5.5' })
  assert.deepEqual(f.read().chat, service.chatConfig)
})

void test('retired chat credentials do not configure or enable a provider without a system row', (t) => {
  const f = fixture(t)
  writeFileSync(
    f.filePath,
    JSON.stringify({
      chat: {
        provider: 'openai',
        model: 'gpt-5',
        apiKey: 'retired-key',
        baseURL: 'https://retired.example/v1',
      },
    })
  )
  const loaded = f.store.store
  const runtime = loaded.system.providerRuntimeConfigs.find((row) => row.provider === 'openai')!
  const defaults = f.normalizer.defaultStore.system.providerRuntimeConfigs.find(
    (row) => row.provider === 'openai'
  )!
  assert.equal(runtime.apiKey, defaults.apiKey)
  assert.equal(runtime.baseURL, defaults.baseURL)
  assert.equal(runtime.enabled, defaults.enabled)
  assert.equal(runtime.defaultModel, defaults.defaultModel)
  assert.deepEqual(loaded.chat, { provider: 'openai', model: 'gpt-5' })
  assert.equal(readFileSync(f.filePath, 'utf8').includes('retired-key'), false)
  assert.equal(readFileSync(f.filePath, 'utf8').includes('retired.example'), false)
})
