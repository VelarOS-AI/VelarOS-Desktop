import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { WebSearchCredentialSettingKeys } from '../../../../../src/mods/web-search/contracts'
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

const AvailableCredentialStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(`encrypted:${value}`, 'utf8'),
  decryptString: (encrypted: Buffer) => encrypted.toString('utf8').replace(/^encrypted:/u, ''),
}

void describe('WebSearchCredentialStore', () => {
  void it('stores only ciphertext in the Mod settings shard', () => {
    const config = createConfigService()
    const store = new WebSearchCredentialStore(config.service, AvailableCredentialStorage)

    store.save('tavily', '  tavily-secret  ')

    const persisted = config.readSettings()[WebSearchCredentialSettingKeys.tavily]
    assert.equal(typeof persisted, 'string')
    assert.notEqual(persisted, 'tavily-secret')
    assert.equal(store.read('tavily'), 'tavily-secret')
    assert.deepEqual(store.status(), {
      configuredProviders: ['tavily'],
      encryptionAvailable: true,
    })
  })

  void it('keeps provider credentials isolated and clears only the selected provider', () => {
    const config = createConfigService()
    const store = new WebSearchCredentialStore(config.service, AvailableCredentialStorage)
    store.save('tavily', 'tavily-secret')
    store.save('exa', 'exa-secret')

    store.save('tavily', '')

    assert.equal(config.readSettings()[WebSearchCredentialSettingKeys.tavily], '')
    assert.equal(store.read('tavily'), '')
    assert.equal(store.read('exa'), 'exa-secret')
    assert.deepEqual(store.status(), {
      configuredProviders: ['exa'],
      encryptionAvailable: true,
    })
  })

  void it('fails closed when credential storage is unavailable', () => {
    const config = createConfigService()
    const store = new WebSearchCredentialStore(config.service, {
      ...AvailableCredentialStorage,
      isEncryptionAvailable: () => false,
    })

    assert.throws(() => store.save('tavily', 'tavily-secret'), /本地凭据存储不可用/u)
    assert.equal(store.read('tavily'), '')
    assert.deepEqual(store.status(), {
      configuredProviders: [],
      encryptionAvailable: false,
    })
  })
})
