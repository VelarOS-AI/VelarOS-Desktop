import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { createFileSecureStorage } from '../../../../../src/main/infrastructure/storage/FileSecureStorage'
import { TavilyCredentialStore } from '../../../../../src/main/infrastructure/storage/TavilyCredentialStore'

void test('Tavily credentials are encrypted, reloadable, and removable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-tavily-credentials-'))
  try {
    const credentialPath = join(root, 'tavily.bin')
    const keyPath = join(root, 'credential-storage.key')
    const createStore = () =>
      new TavilyCredentialStore(() => credentialPath, createFileSecureStorage(keyPath))
    const apiKey = 'test-tavily-credential'
    const store = createStore()

    assert.equal(store.getApiKey(), '')
    store.setApiKey(apiKey)
    assert.equal((await readFile(credentialPath)).includes(apiKey), false)
    assert.equal(createStore().getApiKey(), apiKey)

    store.setApiKey('')
    assert.equal(createStore().getApiKey(), '')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
