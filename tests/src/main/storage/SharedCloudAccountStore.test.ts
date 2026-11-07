import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import type { CloudPasswordSession } from '@velaros/ipc'

import { CloudAccountLocalStore } from '../../../../src/main/application/state/CloudAccountLocalStore'
import { SharedCloudAccountStore } from '../../../../src/main/application/state/SharedCloudAccountStore'
import { type SecureStorageApi } from '../../../../src/main/infrastructure/storage/FileSecureStorage'

const testSecureStorage: SecureStorageApi = {
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(`encrypted:${value}`, 'utf8'),
  decryptString: (encrypted) => {
    const value = encrypted.toString('utf8')
    assert.match(value, /^encrypted:/u)
    return value.slice('encrypted:'.length)
  },
}

function session(accountId: string): CloudPasswordSession {
  return {
    account: {
      id: accountId,
      displayName: `Account ${accountId}`,
      email: `${accountId}@example.com`,
    },
    sessionFamilyId: `family-${accountId}`,
    accessToken: `access-${accountId}`,
    accessExpiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
    refreshToken: `refresh-${accountId}`,
    refreshExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString(),
  }
}

void describe('SharedCloudAccountStore product bindings', () => {
  void test('creates an empty shared registry without importing local credentials', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-account-current-format-'))
    const statePath = join(root, 'device.bin')
    const deviceId = '01234567-89ab-4cde-8f01-23456789abcd'
    try {
      await writeFile(
        statePath,
        testSecureStorage.encryptString(
          JSON.stringify({
            schemaVersion: 3,
            deviceId,
            session: session('old-local-account'),
            offlineRuntime: null,
            productAnalyticsLastAttemptAt: null,
          })
        )
      )
      const store = new SharedCloudAccountStore(
        new CloudAccountLocalStore({
          statePath,
          secureStorage: testSecureStorage,
          readMachineIdentifier: async () => null,
        }),
        { productId: 'velaros.desktop', rootDir: root, secureStorage: testSecureStorage }
      )
      assert.equal(await store.getDeviceId(), deviceId)
      assert.equal(await store.load(), null)
      const registry = JSON.parse(
        testSecureStorage.decryptString(await readFile(join(root, 'account-sessions.local-v1.bin')))
      )
      assert.deepEqual(registry.sessions, {})
      assert.deepEqual(registry.productBindings, {})
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  void test('conditional sign-out preserves replaced credentials and other product bindings', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-conditional-account-clear-'))
    const create = (productId: string): SharedCloudAccountStore =>
      new SharedCloudAccountStore(
        new CloudAccountLocalStore({
          statePath: join(root, `${productId}.bin`),
          secureStorage: testSecureStorage,
          readMachineIdentifier: async () => null,
        }),
        { productId, rootDir: root, secureStorage: testSecureStorage }
      )
    const desktop = create('velaros.desktop')
    const replacement = create('velaros.desktop')
    const workbench = create('velaros.workbench')
    const original = session('first')
    try {
      await desktop.save(original)
      for (const updated of [
        { ...original, accessToken: 'renewed-access' },
        { ...original, refreshToken: 'renewed-refresh' },
        { ...original, sessionFamilyId: 'replacement-family' },
        session('second'),
      ]) {
        await replacement.save(updated)
        const before = await readFile(join(root, 'account-sessions.local-v1.bin'))
        assert.equal(await desktop.clear(original), null)
        assert.deepEqual(await desktop.load(), updated)
        assert.deepEqual(await readFile(join(root, 'account-sessions.local-v1.bin')), before)
      }
      const current = session('second')
      await replacement.save(current)
      assert.deepEqual(await workbench.load(), current)
      assert.equal(await desktop.clear(current), false)
      assert.equal(await desktop.load(), null)
      assert.deepEqual(await workbench.load(), current)
      assert.equal(await desktop.clear(current), null)
      assert.equal(await workbench.clear(current), true)
      assert.equal(await workbench.load(), null)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  void test(
    'reports a lock cleanup failure without retrying it indefinitely',
    { timeout: 2_000 },
    async () => {
      const root = await mkdtemp(join(tmpdir(), 'velaros-account-lock-error-'))
      try {
        const lock = join(root, '.account-sessions.lock')
        await mkdir(lock)
        await writeFile(join(lock, 'unexpected-file'), 'occupied')
        const staleAt = new Date(Date.now() - 180_000)
        await utimes(lock, staleAt, staleAt)
        const store = new SharedCloudAccountStore(
          new CloudAccountLocalStore({
            statePath: join(root, 'device.bin'),
            secureStorage: testSecureStorage,
            readMachineIdentifier: async () => null,
          }),
          { productId: 'velaros.desktop', rootDir: root, secureStorage: testSecureStorage }
        )
        await assert.rejects(store.save(session('account')), { code: 'ENOTEMPTY' })
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  void test('persists account IDs that coincide with object prototype keys', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-account-dictionary-'))
    try {
      const create = (productId: string) =>
        new SharedCloudAccountStore(
          new CloudAccountLocalStore({
            statePath: join(root, `${productId}.bin`),
            secureStorage: testSecureStorage,
            readMachineIdentifier: async () => null,
          }),
          { productId, rootDir: root, secureStorage: testSecureStorage }
        )
      const saved = session('__proto__')
      await create('constructor').save(saved)
      assert.deepEqual(await create('constructor').load(), saved)
      assert.equal((await create('toString').load())?.account.id, '__proto__')
      assert.equal(await create('constructor').clear(), false)
      assert.equal((await create('toString').load())?.account.id, '__proto__')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  void test('shares reusable sessions without coupling product sign-out or account choice', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-product-accounts-'))
    const sharedRoot = join(root, 'shared-account')
    const createStore = (productId: string, stateFile: string): SharedCloudAccountStore =>
      new SharedCloudAccountStore(
        new CloudAccountLocalStore({
          readMachineIdentifier: async () => null,
          secureStorage: testSecureStorage,
          statePath: join(root, stateFile),
        }),
        { productId, rootDir: sharedRoot, secureStorage: testSecureStorage }
      )
    const desktop = createStore('velaros.desktop', 'desktop-state.bin')
    const workbench = createStore('velaros.workbench', 'workbench-state.bin')

    try {
      await desktop.save(session('desktop-account'))
      assert.equal((await workbench.load())?.account.id, 'desktop-account')

      assert.equal(await workbench.clear(), false)
      assert.equal(await workbench.load(), null)
      assert.equal((await desktop.load())?.account.id, 'desktop-account')

      await workbench.save(session('workbench-account'))
      assert.equal((await workbench.load())?.account.id, 'workbench-account')
      assert.equal((await desktop.load())?.account.id, 'desktop-account')

      const replacementDesktop = createStore('velaros.desktop', 'desktop-replacement.bin')
      const replacement = {
        ...session('desktop-account'),
        accessToken: 'replacement-access',
        refreshToken: 'replacement-refresh',
      }
      await replacementDesktop.save(replacement)
      assert.equal(
        await desktop.saveIfCurrent(
          { ...session('desktop-account'), accessToken: 'stale-refresh-result' },
          'refresh-desktop-account'
        ),
        false
      )
      assert.equal((await desktop.load())?.accessToken, 'replacement-access')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
