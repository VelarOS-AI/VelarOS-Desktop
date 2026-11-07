import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { ChatFolderRegistryStore } from '../../../../../src/main/application/state/ChatFolderRegistryStore'

void test('a missing registry is empty; malformed or unreadable registries fail loading', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'folder-registry-errors-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'folders.json')
  const store = new ChatFolderRegistryStore(() => path)
  assert.equal(await store.load(), null)
  await writeFile(path, '{broken')
  await assert.rejects(store.load(), SyntaxError)
  await writeFile(path, JSON.stringify({ version: 999 }))
  await assert.rejects(store.load(), { code: 'VALIDATION' })
  await rm(path)
  await mkdir(path)
  await assert.rejects(store.load(), { code: 'EISDIR' })
})
