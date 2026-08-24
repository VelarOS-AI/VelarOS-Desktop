import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { MediaCredentialStore } from '../../../../../src/mods/image-generation/shared/main/MediaCredentialStore'

function createConfigService() {
  let settings: Record<string, unknown> = {}
  return {
    service: {
      readModSettings: () => ({ ...settings }),
      patchModSettings: (_modId: string, values: Record<string, unknown>) => {
        settings = { ...settings, ...values }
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

void describe('MediaCredentialStore', () => {
  void test('keeps provider secrets isolated and persists ciphertext only', () => {
    const config = createConfigService()
    const store = new MediaCredentialStore(
      config.service,
      AvailableSecureStorage,
      'velaros.image-generation',
      ['openai', 'google'] as const,
      { openai: '$credential.openai', google: '$credential.google' },
      'secure storage unavailable'
    )

    store.save('openai', '  openai-secret  ')
    store.save('google', 'google-secret')
    assert.notEqual(config.readSettings()['$credential.openai'], 'openai-secret')
    assert.equal(store.read('openai'), 'openai-secret')
    assert.equal(store.read('google'), 'google-secret')

    store.save('openai', '')
    assert.equal(store.read('openai'), '')
    assert.equal(store.read('google'), 'google-secret')
    assert.deepEqual(store.status(), {
      configuredProviders: ['google'],
      encryptionAvailable: true,
    })
  })

  void test('fails closed when secure storage is unavailable', () => {
    const config = createConfigService()
    const store = new MediaCredentialStore(
      config.service,
      { ...AvailableSecureStorage, isEncryptionAvailable: () => false },
      'velaros.video-generation',
      ['google'] as const,
      { google: '$credential.google' },
      'secure storage unavailable'
    )

    assert.throws(() => store.save('google', 'secret'), /secure storage unavailable/u)
    assert.equal(store.read('google'), '')
    assert.deepEqual(store.status(), {
      configuredProviders: [],
      encryptionAvailable: false,
    })
  })
})
