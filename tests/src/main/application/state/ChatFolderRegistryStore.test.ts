import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { ChatFolderRegistrySnapshot } from '@velaros/ipc/protocol'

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

function selectedSnapshot(): ChatFolderRegistrySnapshot {
  return {
    version: 1,
    activeFolderId: 'folder',
    updatedAt: 1,
    folders: ['folder', 'other'].map((id) => ({
      id,
      title: id,
      titleManuallyEdited: false,
      isPinned: false,
      sidebarOrder: null,
      createdAt: 1,
      updatedAt: 1,
      memberSessionIds: [`${id}-one`, `${id}-two`],
      activeMemberSessionId: `${id}-one`,
    })),
  }
}

void test('empty teams retain their metadata through sync and async persistence and restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'empty-team-registry-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'folders.json')
  const snapshot = selectedSnapshot()
  const emptyTeam = {
    ...snapshot.folders[0]!,
    title: 'Release team',
    titleManuallyEdited: true,
    isPinned: true,
    sidebarOrder: 2,
    archivedAt: null,
    archivedMembers: [],
    memberSessionIds: [],
    activeMemberSessionId: '',
  }
  snapshot.folders[0] = emptyTeam
  const store = new ChatFolderRegistryStore(() => path)
  store.saveSync(snapshot)
  const reopened = new ChatFolderRegistryStore(() => path)
  assert.deepEqual((await reopened.load())?.folders[0], emptyTeam)
  assert.equal(await reopened.loadActiveMemberSessionId(), null)
  await reopened.save(snapshot)
  assert.deepEqual((await new ChatFolderRegistryStore(() => path).load())?.folders[0], emptyTeam)
})

void test('registry reads wait for previously admitted selection writes', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'folder-selection-read-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const store = new ChatFolderRegistryStore(() => join(directory, 'folders.json'))
  const snapshot = selectedSnapshot()
  await store.save(snapshot)
  snapshot.folders[0]!.activeMemberSessionId = 'folder-two'
  const saving = store.save(snapshot)
  const selected = await store.loadActiveMemberSessionId()
  await saving
  assert.equal(selected, 'folder-two')
})

void test('startup does not guess a different member or group when selection is absent or archived', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'folder-selection-startup-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const store = new ChatFolderRegistryStore(() => join(directory, 'folders.json'))
  for (const selection of [
    'valid',
    'none',
    'missing-group',
    'missing-member',
    'archived-group',
    'archived-member',
  ]) {
    const snapshot = selectedSnapshot()
    if (selection === 'none') snapshot.activeFolderId = ''
    if (selection === 'missing-group') snapshot.activeFolderId = 'missing'
    if (selection === 'missing-member') snapshot.folders[0]!.activeMemberSessionId = 'other-one'
    if (selection === 'archived-group') snapshot.folders[0]!.archivedAt = 1
    if (selection === 'archived-member')
      snapshot.folders[0]!.archivedMembers = [{ memberSessionId: 'folder-one', archivedAt: 1 }]
    await store.save(snapshot)
    assert.equal(
      await store.loadActiveMemberSessionId(),
      selection === 'valid' ? 'folder-one' : null,
      selection
    )
  }
})
