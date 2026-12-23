import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { SystemConfig } from '@velaros/ipc'

import {
  HookControlCommands,
  type HookControlCommandsOptions,
} from '@main/adapters/hooks/HookControlCommands'
import { createConfigNormalizer } from '@main/application/services/ConfigNormalizer'
import { createConfigService } from '@main/application/services/ConfigService'
import { mergeHookConfigPatch, redactControlPlaneConfig } from '@main/domain/rules/HooksConfig'

import { createTestModelProviderCollection } from '../model/modelProviderFixture'

function fixture() {
  const providers = createTestModelProviderCollection()
  let value = createConfigNormalizer(providers).defaultStore
  const config = createConfigService(
    {
      get store() {
        return structuredClone(value)
      },
      watchExternalChanges: () => () => undefined,
      writeStore: (next) => {
        value = structuredClone(next)
      },
    },
    providers
  )
  const broadcasts: unknown[] = []
  const authorization = { assertCurrent: () => undefined }
  const options: HookControlCommandsOptions = {
    config,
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
  }
}

void test('config patch preserves nested siblings and replaces arrays without mutating inputs', () => {
  const current = { nested: { keep: 1, change: 2 }, list: [1, 2] }
  const patch = { nested: { change: 3 }, list: [4] }
  assert.deepEqual(mergeHookConfigPatch(current, patch), {
    nested: { keep: 1, change: 3 },
    list: [4],
  })
  assert.deepEqual(current, { nested: { keep: 1, change: 2 }, list: [1, 2] })
  assert.deepEqual(patch, { nested: { change: 3 }, list: [4] })
})

void test('patch keys remain own data properties without invoking prototype setters', () => {
  const patch = JSON.parse(
    '{"__proto__":{"polluted":true},"nested":{"constructor":{"prototype":{"polluted":true}}}}'
  )
  const result = mergeHookConfigPatch({ nested: {} }, patch)
  assert.equal(Object.getPrototypeOf(result), Object.prototype)
  assert.equal(Object.hasOwn(result, '__proto__'), true)
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false)
  assert.equal(Object.getPrototypeOf(result.nested), Object.prototype)
})

void test('config reads and patch receipts redact credentials while storage retains them', async () => {
  const f = fixture()
  const secret = 'configured-value-secret'
  const providerRuntimeConfigs = f.config.systemConfig.providerRuntimeConfigs.map((runtime) =>
    runtime.provider === 'openai' ? { ...runtime, apiKey: secret } : runtime
  )
  const response = await f.controller.configOp(
    { kind: 'config_op', key: 'system', op: 'patch', patch: { providerRuntimeConfigs } },
    f.authorization
  )
  const stored = f.config.systemConfig.providerRuntimeConfigs.find(
    (row) => row.provider === 'openai'
  )!
  assert.equal(stored.apiKey, secret)
  assert.equal(
    (response.config as SystemConfig).providerRuntimeConfigs.find(
      (row) => row.provider === 'openai'
    )?.apiKey,
    '[configured]'
  )
  const before = f.broadcasts.length
  const read = await f.controller.configOp(
    { kind: 'config_op', key: 'system', op: 'get' },
    f.authorization
  )
  assert.equal(
    (read.config as SystemConfig).providerRuntimeConfigs.find((row) => row.provider === 'openai')
      ?.apiKey,
    '[configured]'
  )
  assert.equal(f.broadcasts.length, before)
  assert.deepEqual(redactControlPlaneConfig({ emptyToken: '', nilSecret: null }), {
    emptyToken: '',
    nilSecret: null,
  })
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
