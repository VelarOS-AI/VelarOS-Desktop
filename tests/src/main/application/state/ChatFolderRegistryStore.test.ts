import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { ChatFolderRegistrySnapshot } from '@velaros/ipc/protocol'

import { ChatFolderRegistryStore } from '../../../../../src/main/application/state/ChatFolderRegistryStore'

void test('a missing registry is empty; malformed registries are quarantined and unreadable registries retain errors', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'folder-registry-errors-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'folders.json')
  const store = new ChatFolderRegistryStore(() => path)
  assert.equal(await store.load(), null)
  await writeFile(path, '{broken')
  assert.equal(await store.load(), null)
  const quarantine = (await readdir(directory)).find((name) =>
    name.startsWith('folders.json.corrupt-')
  )!
  assert.equal(await readFile(join(directory, quarantine), 'utf8'), '{broken')
  await writeFile(path, JSON.stringify({ version: 999 }))
  assert.equal(await store.load(), null)
  await store.save(selectedSnapshot())
  assert.equal((await store.load())?.activeSessionId, 'folder-one')
  await rm(path)
  await mkdir(path)
  await assert.rejects(store.load(), { code: 'EISDIR' })
})

function selectedSnapshot(): ChatFolderRegistrySnapshot {
  return {
    version: 3,
    activeSessionId: 'folder-one',
    updatedAt: 1,
    folders: ['folder', 'other'].map((id) => ({
      id,
      title: id,
      isPinned: false,
      sidebarOrder: null,
      createdAt: 1,
      updatedAt: 1,
      memberSessionIds: [`${id}-one`, `${id}-two`],
    })),
  }
}

void test('empty folders retain user metadata without selecting a conversation', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'empty-team-registry-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'folders.json')
  const snapshot = selectedSnapshot()
  const emptyTeam = {
    ...snapshot.folders[0]!,
    title: 'Release team',
    isPinned: true,
    sidebarOrder: 2,
    archivedAt: null,
    memberSessionIds: [],
  }
  snapshot.folders[0] = emptyTeam
  snapshot.activeSessionId = null
  const store = new ChatFolderRegistryStore(() => path)
  store.saveSync(snapshot)
  const reopened = new ChatFolderRegistryStore(() => path)
  assert.deepEqual((await reopened.load())?.folders[0], emptyTeam)
  assert.equal(await reopened.loadActiveSessionId(), null)
  await reopened.save(snapshot)
  assert.deepEqual((await new ChatFolderRegistryStore(() => path).load())?.folders[0], emptyTeam)
})

void test('registry reads wait for previously admitted selection writes', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'folder-selection-read-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const store = new ChatFolderRegistryStore(() => join(directory, 'folders.json'))
  const snapshot = selectedSnapshot()
  await store.save(snapshot)
  snapshot.activeSessionId = 'folder-two'
  const saving = store.save(snapshot)
  const selected = await store.loadActiveSessionId()
  await saving
  assert.equal(selected, 'folder-two')
})

void test('registry selection uses an actual session ID independently of folder display metadata', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'folder-selection-startup-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const store = new ChatFolderRegistryStore(() => join(directory, 'folders.json'))
  for (const selection of ['valid', 'none', 'standalone', 'archived-group']) {
    const snapshot = selectedSnapshot()
    if (selection === 'none') snapshot.activeSessionId = null
    if (selection === 'standalone') snapshot.activeSessionId = 'standalone-session'
    if (selection === 'archived-group') snapshot.folders[0]!.archivedAt = 1
    await store.save(snapshot)
    assert.equal(
      await store.loadActiveSessionId(),
      selection === 'none'
        ? null
        : selection === 'standalone'
          ? 'standalone-session'
          : 'folder-one',
      selection
    )
  }
})
