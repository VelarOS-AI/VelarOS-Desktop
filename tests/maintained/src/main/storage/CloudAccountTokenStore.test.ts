import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { AppError } from '@velaros-ai/core/error'

import { CloudAccountTokenStore } from '../../../../../apps/desktop/src/main/storage/account/CloudAccountTokenStore'
import type { SecureStorageAdapter } from '../../../../../apps/desktop/src/main/storage/core/SecureStorage'

class CountingSecureStorage implements SecureStorageAdapter {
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

async function withStorePaths(
  run: (paths: { statePath: string; legacyIdentityPath: string }) => Promise<void>
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'velaros-cloud-account-store-'))
  try {
    await run({
      statePath: join(root, 'cloud-account-session.bin'),
      legacyIdentityPath: join(root, 'cloud-installation-identity.bin'),
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

void describe('CloudAccountTokenStore secure-state envelope', () => {
  void test('shares one secure-state read across device, session, and offline runtime restores', async () => {
    await withStorePaths(async ({ statePath, legacyIdentityPath }) => {
      const secureStorage = new CountingSecureStorage()
      const createStore = (): CloudAccountTokenStore =>
        new CloudAccountTokenStore({
          secureStorage,
          statePath,
          legacyInstallationIdentityPath: legacyIdentityPath,
        })

      const first = createStore()
      const [deviceId, session, offlineRuntime] = await Promise.all([
        first.getDeviceId(),
        first.load(),
        first.loadOfflineRuntime(),
      ])
      assert.match(deviceId, /^[0-9a-f-]{36}$/u)
      assert.equal(session, null)
      assert.equal(offlineRuntime, null)
      assert.equal(secureStorage.decryptCount, 0)
      assert.equal(secureStorage.encryptCount, 1)

      secureStorage.resetCounts()
      const second = createStore()
      const [restoredDeviceId, restoredSession, restoredOfflineRuntime] = await Promise.all([
        second.getDeviceId(),
        second.load(),
        second.loadOfflineRuntime(),
      ])
      assert.equal(restoredDeviceId, deviceId)
      assert.equal(restoredSession, null)
      assert.equal(restoredOfflineRuntime, null)
      assert.equal(secureStorage.decryptCount, 1)
      assert.equal(secureStorage.encryptCount, 0)

      await second.clear()
      assert.equal(await second.getDeviceId(), deviceId)
      assert.equal(secureStorage.decryptCount, 1)
      assert.equal(secureStorage.encryptCount, 1)

      secureStorage.resetCounts()
      const afterSignOut = createStore()
      assert.equal(await afterSignOut.getDeviceId(), deviceId)
      assert.equal(await afterSignOut.load(), null)
      assert.equal(secureStorage.decryptCount, 1)
      assert.equal(secureStorage.encryptCount, 0)
    })
  })

  void test('migrates the v2 session and installation identity into one encrypted envelope', async () => {
    await withStorePaths(async ({ statePath, legacyIdentityPath }) => {
      const secureStorage = new CountingSecureStorage()
      const deviceId = 'd9dc3c29-1ced-47d5-9b96-4bad914aaf91'
      await writeFile(
        statePath,
        secureStorage.encryptString(
          JSON.stringify({ schemaVersion: 2, session: null, offlineRuntime: null })
        )
      )
      await writeFile(legacyIdentityPath, secureStorage.encryptString(deviceId))
      secureStorage.resetCounts()

      const migrated = new CloudAccountTokenStore({
        secureStorage,
        statePath,
        legacyInstallationIdentityPath: legacyIdentityPath,
      })
      assert.equal(await migrated.getDeviceId(), deviceId)
      assert.equal(await migrated.load(), null)
      assert.equal(secureStorage.decryptCount, 2)
      assert.equal(secureStorage.encryptCount, 1)
      await assert.rejects(readFile(legacyIdentityPath), { code: 'ENOENT' })

      secureStorage.resetCounts()
      const restored = new CloudAccountTokenStore({
        secureStorage,
        statePath,
        legacyInstallationIdentityPath: legacyIdentityPath,
      })
      assert.equal(await restored.getDeviceId(), deviceId)
      assert.equal(await restored.load(), null)
      assert.equal(secureStorage.decryptCount, 1)
      assert.equal(secureStorage.encryptCount, 0)
    })
  })

  void test('does not cache a rejected secure-storage request', async () => {
    await withStorePaths(async ({ statePath, legacyIdentityPath }) => {
      const secureStorage = new CountingSecureStorage(false)
      let rejectionCount = 0
      const store = new CloudAccountTokenStore({
        secureStorage,
        statePath,
        legacyInstallationIdentityPath: legacyIdentityPath,
        onSecureStorageAccessRejected: () => {
          rejectionCount += 1
        },
      })

      const rejected = (error: unknown): boolean =>
        error instanceof AppError && error.code === 'SECURE_STORAGE_ACCESS_REJECTED'
      await assert.rejects(store.getDeviceId(), rejected)
      await assert.rejects(store.getDeviceId(), rejected)
      assert.equal(rejectionCount, 2)
    })
  })
})
