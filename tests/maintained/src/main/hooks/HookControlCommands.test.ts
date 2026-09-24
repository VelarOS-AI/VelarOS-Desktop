import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { HookControlCommands, type HookControlCommandsOptions } from '@main/platform/adapters/hooks/HookControlCommands'
import { createConfigNormalizer } from '@main/platform/application/services/ConfigNormalizer'
import { createConfigService } from '@main/platform/application/services/ConfigService'
import { IpcChannel } from '@velaros/ipc'
import { createTestModelProviderCollection } from '../model/modelProviderFixture'
import { mergeHookConfigPatch, redactControlPlaneConfig } from '@main/platform/domain/rules/HooksConfig'

function fixture() {
  const providers = createTestModelProviderCollection()
  let value = createConfigNormalizer(providers).defaultStore
  const config = createConfigService(
    {
      get store() {
        return structuredClone(value)
      },
      writeStore: (next) => {
        value = structuredClone(next)
      },
    },
    providers
  )
  const broadcasts: unknown[] = []
  const installed: string[] = []
  const toggled: string[] = []
  const catalog = { generatedAt: 1, plugins: [] }
  const overview = {
    registryAvailable: true,
    degradedReason: null,
    packs: [],
    bundled: [],
    generation: 2,
  }
  const authorization = { assertCurrent: () => undefined }
  const options: HookControlCommandsOptions = {
    config,
    resources: {
      listCatalog: () => catalog,
      setEnabled: (id, enabled) => {
        toggled.push(`${id}:${enabled}`)
        return catalog
      },
    },
    installer: {
      install: async (id) => {
        installed.push(id)
      },
    },
    mods: {
      getOverview: async () => overview,
      setEnabled: async (id, enabled) => {
        toggled.push(`${id}:${enabled}`)
        return { ok: true, reloadRequired: false }
      },
    },
    renderer: {
      broadcast: (channel, payload) => {
        broadcasts.push({ channel, payload })
      },
    },
    controlPlaneAccess: () => true,
  }
  return {
    controller: new HookControlCommands(options),
    options,
    config,
    authorization,
    broadcasts,
    installed,
    toggled,
    catalog,
    overview,
  }
}

test('config patch preserves nested siblings and replaces arrays without mutating inputs', () => {
  const current = { nested: { keep: 1, change: 2 }, list: [1, 2] }
  const patch = { nested: { change: 3 }, list: [4] }
  assert.deepEqual(mergeHookConfigPatch(current, patch), {
    nested: { keep: 1, change: 3 },
    list: [4],
  })
  assert.deepEqual(current, { nested: { keep: 1, change: 2 }, list: [1, 2] })
  assert.deepEqual(patch, { nested: { change: 3 }, list: [4] })
})

test('patch keys remain own data properties without invoking prototype setters', () => {
  const patch = JSON.parse(
    '{"__proto__":{"polluted":true},"nested":{"constructor":{"prototype":{"polluted":true}}}}'
  )
  const result = mergeHookConfigPatch({ nested: {} }, patch)
  assert.equal(Object.getPrototypeOf(result), Object.prototype)
  assert.equal(Object.hasOwn(result, '__proto__'), true)
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false)
  assert.equal(Object.getPrototypeOf(result.nested), Object.prototype)
})

test('config reads and patch receipts redact credentials while storage retains them', async () => {
  const f = fixture()
  const secret = 'configured-value-secret'
  const response = await f.controller.configOp(
    { kind: 'config_op', key: 'chat', op: 'patch', patch: { apiKey: secret } },
    f.authorization
  )
  assert.equal(f.config.chatConfig.apiKey, secret)
  assert.equal((response.config as { apiKey: string }).apiKey, '[configured]')
  const before = f.broadcasts.length
  const read = await f.controller.configOp(
    { kind: 'config_op', key: 'chat', op: 'get' },
    f.authorization
  )
  assert.equal((read.config as { apiKey: string }).apiKey, '[configured]')
  assert.equal(f.broadcasts.length, before)
  assert.deepEqual(redactControlPlaneConfig({ emptyToken: '', nilSecret: null }), {
    emptyToken: '',
    nilSecret: null,
  })
})

test('Mod and resource management use the same service ports as settings and retain their existing access policy', async () => {
  const f = fixture()
  f.options.controlPlaneAccess = () => false
  const result = await f.controller.modOp(
    { kind: 'mod_op', op: 'set_enabled', modId: 'test', enabled: false },
    f.authorization
  )
  assert.deepEqual(result, {
    modId: 'test',
    enabled: false,
    ok: true,
    reloadRequired: false,
    overview: f.overview,
  })
  await f.controller.pluginOp(
    { kind: 'plugin_op', op: 'set_enabled', pluginId: 'whisper', enabled: true },
    f.authorization
  )
  assert.deepEqual(f.toggled, ['test:false', 'whisper:true'])
  await assert.rejects(
    f.controller.pluginOp(
      { kind: 'plugin_op', op: 'install', pluginId: 'missing' },
      f.authorization
    ),
    /Unknown resource plugin/
  )
  assert.deepEqual(f.installed, [])
})

test('installation returns its admission receipt while the resource owner keeps the download alive', async () => {
  const f = fixture()
  let finish!: () => void
  const installing = new Promise<void>((resolve) => {
    finish = resolve
  })
  f.options.installer.install = () => installing
  const result = await f.controller.pluginOp(
    { kind: 'plugin_op', op: 'install', pluginId: 'whisper' },
    f.authorization
  )
  assert.equal(result.installStarted, true)
  finish()
  await installing
})

void describe('Desktop hook control-plane config redaction', () => {
  void test('keeps configuration shape while removing nested credentials', () => {
    const redacted = redactControlPlaneConfig({
      provider: 'gateway',
      apiKey: 'sk-this-is-a-real-looking-secret',
      emptyToken: '',
      baseURL: 'https://example.test/v1',
      project: { privateKeyPath: '/tmp/signing.pem' },
      mcpServers: [
        {
          name: 'demo',
          env: {
            OPENAI_API_KEY: 'secret-from-env',
            LOG_LEVEL: 'debug',
          },
          args: ['--token=hidden-value', '--endpoint', 'https://example.test'],
        },
      ],
    })

    assert.deepEqual(redacted, {
      provider: 'gateway',
      apiKey: '[configured]',
      emptyToken: '',
      baseURL: 'https://example.test/v1',
      project: { privateKeyPath: '/tmp/signing.pem' },
      mcpServers: [
        {
          name: 'demo',
          env: {
            OPENAI_API_KEY: '[configured]',
            LOG_LEVEL: 'debug',
          },
          args: ['--token=[configured]', '--endpoint', 'https://example.test'],
        },
      ],
    })
  })

  void test('redacts bearer credentials embedded in otherwise ordinary strings', () => {
    assert.equal(
      redactControlPlaneConfig('Authorization: Bearer secret-value'),
      'Authorization: Bearer [configured]'
    )
  })
})
