import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { createFileSecureStorage } from '../../../../../src/main/storage/core/SecureStorage'

void describe('file credential storage', () => {
  void test('persists encrypted credentials under an app-local key without an OS keychain', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-file-credentials-'))
    const keyPath = join(root, 'credential-storage.key')
    try {
      const first = createFileSecureStorage(keyPath)
      assert.equal(first.isEncryptionAvailable(), true)

      const plaintext = 'credential-value'
      const encrypted = first.encryptString(plaintext)
      assert.equal(encrypted.includes(Buffer.from(plaintext, 'utf8')), false)
      assert.equal(first.decryptString(encrypted), plaintext)

      const second = createFileSecureStorage(keyPath)
      assert.equal(second.decryptString(encrypted), plaintext)
      assert.equal((await readFile(keyPath)).length, 32)
      assert.equal((await stat(keyPath)).mode & 0o777, 0o600)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  void test('rejects legacy and tampered payloads without consulting another backend', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-file-credentials-'))
    try {
      const storage = createFileSecureStorage(join(root, 'credential-storage.key'))
      assert.throws(() => storage.decryptString(Buffer.from('legacy-safe-storage-payload')))

      const encrypted = storage.encryptString('credential-value')
      encrypted[encrypted.length - 1] = encrypted[encrypted.length - 1]! ^ 0xff
      assert.throws(() => storage.decryptString(encrypted))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
