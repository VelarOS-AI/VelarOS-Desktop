import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import type { CloudPasswordSession } from '@velaros/ipc'

import { CloudAccountTokenStore } from '../../../../../src/main/storage/account/CloudAccountTokenStore'
import { SharedCloudAccountStore } from '../../../../../src/main/storage/account/SharedCloudAccountStore'
import type { SecureStorageAdapter } from '../../../../../src/main/storage/core/SecureStorage'

const testSecureStorage: SecureStorageAdapter = {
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
  void test('shares reusable sessions without coupling product sign-out or account choice', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-product-accounts-'))
    const sharedRoot = join(root, 'shared-account')
    const createStore = (productId: string, stateFile: string): SharedCloudAccountStore =>
      new SharedCloudAccountStore(
        new CloudAccountTokenStore({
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
