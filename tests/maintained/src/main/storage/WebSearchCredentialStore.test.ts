import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { WebSearchSettingKeys } from '../../../../../src/mods/web-search/contracts'
import { WebSearchCredentialStore } from '../../../../../src/mods/web-search/main/runtime/WebSearchCredentialStore'

interface MemoryModSettings {
  [key: string]: unknown
}

function createConfigService() {
  let settings: MemoryModSettings = {}
  return {
    service: {
      readModSettings: () => ({ ...settings }),
      patchModSettings: (_modId: string, values: Record<string, unknown>) => {
        settings = { ...settings, ...values }
        return { [_modId]: { ...settings } }
      },
    },
    readSettings: () => ({ ...settings }),
  }
}

const AvailableSecureStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(`encrypted:${value}`, 'utf8'),
  decryptString: (encrypted: Buffer) => encrypted.toString('utf8').replace(/^encrypted:/u, ''),
}

void describe('WebSearchCredentialStore', () => {
  void it('stores only ciphertext in the Mod settings shard', () => {
    const config = createConfigService()
    const store = new WebSearchCredentialStore(config.service, AvailableSecureStorage)

    store.save('  tavily-secret  ')

    const persisted = config.readSettings()[WebSearchSettingKeys.encryptedApiKey]
    assert.equal(typeof persisted, 'string')
    assert.notEqual(persisted, 'tavily-secret')
    assert.equal(store.read(), 'tavily-secret')
    assert.deepEqual(store.status(), { configured: true, encryptionAvailable: true })
  })

  void it('clears the encrypted credential without exposing its old value', () => {
    const config = createConfigService()
    const store = new WebSearchCredentialStore(config.service, AvailableSecureStorage)
    store.save('tavily-secret')

    store.save('')

    assert.equal(config.readSettings()[WebSearchSettingKeys.encryptedApiKey], '')
    assert.equal(store.read(), '')
    assert.deepEqual(store.status(), { configured: false, encryptionAvailable: true })
  })

  void it('fails closed when secure storage is unavailable', () => {
    const config = createConfigService()
    const store = new WebSearchCredentialStore(config.service, {
      ...AvailableSecureStorage,
      isEncryptionAvailable: () => false,
    })

    assert.throws(() => store.save('tavily-secret'), /安全存储不可用/u)
    assert.equal(store.read(), '')
    assert.deepEqual(store.status(), { configured: false, encryptionAvailable: false })
  })
})
