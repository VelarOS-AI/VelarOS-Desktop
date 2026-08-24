import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  WebSearchCredentialSettingKeys,
  WebSearchSettingKeys,
} from '../../../../../src/mods/web-search/contracts'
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
    const store = new WebSearchCredentialStore(config.service, AvailableSecureStorage)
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

  void it('reads and clears the legacy single Tavily credential', () => {
    const config = createConfigService()
    config.service.patchModSettings('velaros.web-search', {
      [WebSearchSettingKeys.legacyEncryptedApiKey]: Buffer.from(
        'encrypted:legacy-tavily',
        'utf8'
      ).toString('base64'),
    })
    const store = new WebSearchCredentialStore(config.service, AvailableSecureStorage)

    assert.equal(store.read('tavily'), 'legacy-tavily')
    store.save('tavily', '')
    assert.equal(store.read('tavily'), '')
    assert.equal(config.readSettings()[WebSearchSettingKeys.legacyEncryptedApiKey], '')
  })

  void it('fails closed when secure storage is unavailable', () => {
    const config = createConfigService()
    const store = new WebSearchCredentialStore(config.service, {
      ...AvailableSecureStorage,
      isEncryptionAvailable: () => false,
    })

    assert.throws(() => store.save('tavily', 'tavily-secret'), /安全存储不可用/u)
    assert.equal(store.read('tavily'), '')
    assert.deepEqual(store.status(), {
      configuredProviders: [],
      encryptionAvailable: false,
    })
  })
})
