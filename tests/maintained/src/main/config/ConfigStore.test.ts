import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'

import { createConfigNormalizer } from '../../../../../src/main/platform/application/services/ConfigNormalizer'
import { createConfigStore } from '../../../../../src/main/platform/application/state/ConfigStore'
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

test('configuration uses real files, atomic snapshots and private file permissions', (t) => {
  const f = fixture(t)
  const first = f.store.store
  first.mods = { 'fixture.mod': { keep: 'value' } }
  f.store.writeStore(first)
  first.mods = { 'fixture.mod': { keep: 'mutated elsewhere' } }
  assert.deepEqual(f.store.store.mods, { 'fixture.mod': { keep: 'value' } })
  const disk = f.read()
  disk.project.git.githubToken = 'manual-edit'
  writeFileSync(f.filePath, JSON.stringify(disk))
  assert.equal(f.store.store.project.git.githubToken, 'manual-edit')
  assert.equal(statSync(f.filePath).mode & 0o777, 0o600)
  assert.deepEqual(readdirSync(f.directory), ['settings.json'])
})

test('corrupt configuration is backed up exactly before defaults replace it', (t) => {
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

test('read-only configuration performs no implicit write or corruption recovery', (t) => {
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

test('normalizer and filesystem errors leave the existing configuration intact', (t) => {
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

test('invalid writes do not change disk and environment values come from explicit injection', (t) => {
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
    withEnvironment.normalizeStore({ chat: { provider: 'openai' } } as never).chat.apiKey,
    'fixture-env-key'
  )
  assert.equal(
    withoutEnvironment.normalizeStore({ chat: { provider: 'openai' } } as never).chat.apiKey,
    ''
  )
})

test('normalization drops retired context, embedding and memory settings', () => {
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
