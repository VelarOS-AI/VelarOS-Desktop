import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { createFileSecureStorage } from '../../../../../src/main/infrastructure/storage/FileSecureStorage'
import { WebSearchCredentialStore } from '../../../../../src/main/infrastructure/storage/WebSearchCredentialStore'

void test('search settings and credentials are encrypted and reloadable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-web-search-credentials-'))
  try {
    const credentialPath = join(root, 'web-search.bin')
    const keyPath = join(root, 'credential-storage.key')
    const createStore = () =>
      new WebSearchCredentialStore(() => credentialPath, createFileSecureStorage(keyPath))
    const apiKey = 'test-custom-credential'
    const store = createStore()
    const defaults = { provider: 'browser', tavilyApiKey: '', custom: null } as const
    const custom = { name: 'Gateway', endpoint: 'https://example.com/v1/search', apiKey }
    const settings = { provider: 'custom', tavilyApiKey: 'tavily-key', custom } as const
    assert.deepEqual(store.read(), defaults)
    store.write(settings)
    assert.equal((await readFile(credentialPath)).includes(apiKey), false)
    assert.deepEqual(createStore().read(), settings)
    store.write(defaults)
    assert.deepEqual(createStore().read(), defaults)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
