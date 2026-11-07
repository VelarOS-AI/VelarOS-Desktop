import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { AppError } from '@velaros-ai/velaros/core/error'

import { CloudAccountLocalStore } from '../../../../src/main/application/state/CloudAccountLocalStore'
import { type SecureStorageApi } from '../../../../src/main/infrastructure/storage/FileSecureStorage'

class CountingSecureStorage implements SecureStorageApi {
  decryptCount = 0
  encryptCount = 0

  constructor(public available = true) {}

  public isEncryptionAvailable(): boolean {
    return this.available
  }

  public decryptString(encrypted: Buffer): string {
    this.decryptCount += 1
    const value = encrypted.toString('utf8')
    if (!value.startsWith('encrypted:')) throw new Error('invalid encrypted fixture')
    return value.slice('encrypted:'.length)
  }

  public encryptString(value: string): Buffer {
    this.encryptCount += 1
    return Buffer.from(`encrypted:${value}`, 'utf8')
  }

  public resetCounts(): void {
    this.decryptCount = 0
    this.encryptCount = 0
  }
}

async function withStorePaths(run: (paths: { statePath: string }) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'velaros-cloud-account-store-'))
  try {
    await run({
      statePath: join(root, 'cloud-account-session.bin'),
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

void describe('CloudAccountLocalStore secure-state envelope', () => {
  void test('uses the injected machine identity only when creating a device record', async () => {
    await withStorePaths(async ({ statePath }) => {
      let reads = 0
      const options = {
        statePath,
        secureStorage: new CountingSecureStorage(),
        readMachineIdentifier: async () => {
          reads++
          return 'MACHINE-ID-EXAMPLE'
        },
      }
      const initial = new CloudAccountLocalStore(options)
      const [deviceId, concurrentId] = await Promise.all([
        initial.getDeviceId(),
        initial.getDeviceId(),
      ])
      assert.equal(deviceId, concurrentId)
      assert.equal(reads, 1)
      assert.equal(await new CloudAccountLocalStore(options).getDeviceId(), deviceId)
      assert.equal(reads, 1)
      const second = new CloudAccountLocalStore({ ...options, statePath: `${statePath}.second` })
      assert.equal(await second.getDeviceId(), deviceId)
      assert.equal(reads, 2)
    })
  })

  void test('shares one secure-state read across device and offline runtime restores', async () => {
    await withStorePaths(async ({ statePath }) => {
      const secureStorage = new CountingSecureStorage()
      const createStore = (): CloudAccountLocalStore =>
        new CloudAccountLocalStore({
          readMachineIdentifier: async () => null,
          secureStorage,
          statePath,
        })

      const first = createStore()
      const [deviceId, offlineRuntime] = await Promise.all([
        first.getDeviceId(),
        first.loadOfflineRuntime(),
      ])
      assert.match(deviceId, /^[0-9a-f-]{36}$/u)
      assert.equal(offlineRuntime, null)
      assert.equal(secureStorage.decryptCount, 0)
      assert.equal(secureStorage.encryptCount, 1)

      secureStorage.resetCounts()
      const second = createStore()
      const [restoredDeviceId, restoredOfflineRuntime] = await Promise.all([
        second.getDeviceId(),
        second.loadOfflineRuntime(),
      ])
      assert.equal(restoredDeviceId, deviceId)
      assert.equal(restoredOfflineRuntime, null)
      assert.equal(secureStorage.decryptCount, 1)
      assert.equal(secureStorage.encryptCount, 0)

      await second.saveProductAnalyticsLastAttemptAt(1000)
      assert.equal(await second.getDeviceId(), deviceId)
      assert.equal(secureStorage.decryptCount, 1)
      assert.equal(secureStorage.encryptCount, 1)

      secureStorage.resetCounts()
      const afterReload = createStore()
      assert.equal(await afterReload.getDeviceId(), deviceId)
      assert.equal(secureStorage.decryptCount, 1)
      assert.equal(secureStorage.encryptCount, 0)
    })
  })

  void test('does not cache an unavailable credential-storage request', async () => {
    await withStorePaths(async ({ statePath }) => {
      const secureStorage = new CountingSecureStorage(false)
      let rejectionCount = 0
      const store = new CloudAccountLocalStore({
        readMachineIdentifier: async () => null,
        secureStorage,
        statePath,
        onCredentialStorageUnavailable: () => {
          rejectionCount += 1
        },
      })

      const rejected = (error: unknown): boolean =>
        error instanceof AppError && error.code === 'STORAGE'
      await assert.rejects(store.getDeviceId(), rejected)
      await assert.rejects(store.getDeviceId(), rejected)
      assert.equal(rejectionCount, 2)
    })
  })

  void test('persists the product analytics upload rate limit across restarts', async () => {
    await withStorePaths(async ({ statePath }) => {
      const secureStorage = new CountingSecureStorage()
      const attemptedAt = Date.parse('2026-08-29T08:00:00.000Z')
      const first = new CloudAccountLocalStore({
        readMachineIdentifier: async () => null,
        secureStorage,
        statePath,
      })

      assert.equal(await first.loadProductAnalyticsLastAttemptAt(), null)
      await first.saveProductAnalyticsLastAttemptAt(attemptedAt)

      const restarted = new CloudAccountLocalStore({
        readMachineIdentifier: async () => null,
        secureStorage,
        statePath,
      })
      assert.equal(await restarted.loadProductAnalyticsLastAttemptAt(), attemptedAt)
    })
  })
})
