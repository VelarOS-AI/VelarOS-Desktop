import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  type ChatSessionStateDiskEntry,
  type ChatSessionStateSaveSnapshot,
  ChatSessionStorageVersion,
} from '@velaros/ipc'

import {
  type SessionInspectionOptions,
  SessionInspectionService,
} from '@main/application/services/SessionInspectionService'

function snapshot(
  folderId: string,
  updatedAt: number,
  space = 'project'
): ChatSessionStateSaveSnapshot {
  return {
    version: ChatSessionStorageVersion,
    session: { folderId, updatedAt, space },
    timelines: [],
    workerThreads: [],
  }
}

function entry(id: string, folderId: string, updatedAt: number): ChatSessionStateDiskEntry {
  return { sessionId: id, data: JSON.stringify(snapshot(folderId, updatedAt).session) }
}

function fixture() {
  const options: SessionInspectionOptions = {
    analytics: { recordSessionSnapshot: () => {}, markSessionLoaded: () => {} },
    recordHistoryEvent: () => {},
    loadAllSessions: async () => [entry('old', 'folder', 1), entry('new', 'folder', 2)],
    loadFolderRegistry: async () => null,
  }
  return { options, service: new SessionInspectionService(options) }
}

void test('session addressing prefers exact member, then most recently saved member', async () => {
  const f = fixture()
  assert.deepEqual(await f.service.resolveHookMemberSessionId(' old '), {
    sessionId: 'old',
    found: true,
  })
  assert.deepEqual(await f.service.resolveHookMemberSessionId('folder'), {
    sessionId: 'new',
    found: true,
  })
  f.service.saved('old', snapshot('folder', 3))
  assert.deepEqual(await f.service.resolveHookMemberSessionId('folder'), {
    sessionId: 'old',
    found: true,
  })
})

void test('concurrent index readers share a load and committed save wins over its old snapshot', async () => {
  const f = fixture()
  const loading = Promise.withResolvers<ChatSessionStateDiskEntry[]>()
  const entered = Promise.withResolvers<void>()
  let reads = 0
  f.options.loadAllSessions = () => {
    reads++
    entered.resolve()
    return loading.promise
  }
  const first = f.service.resolveHookMemberSessionId('folder')
  const second = f.service.resolveHookMemberSessionId('old')
  await entered.promise
  f.service.saved('old', snapshot('folder', 4, 'browser'))
  loading.resolve([entry('old', 'folder', 1), entry('new', 'folder', 2)])
  assert.deepEqual(await first, { sessionId: 'old', found: true })
  assert.deepEqual(await second, { sessionId: 'old', found: true })
  assert.equal(await f.service.resolveHookSessionSpace('old'), 'browser')
  assert.equal(reads, 1)
})

void test('save callback during storage lookup cannot be overwritten by that lookup', async () => {
  const f = fixture()
  f.options.loadAllSessions = async () => {
    f.service.saved('old', snapshot('folder', 4))
    return [entry('old', 'folder', 1), entry('new', 'folder', 2)]
  }
  assert.equal((await f.service.resolveHookMemberSessionId('folder')).sessionId, 'old')
})

void test('deletion during load survives stale reloads and a later committed save restores it', async () => {
  const f = fixture()
  const loading = Promise.withResolvers<ChatSessionStateDiskEntry[]>()
  const entered = Promise.withResolvers<void>()
  f.options.loadAllSessions = () => {
    entered.resolve()
    return loading.promise
  }
  const resolved = f.service.resolveHookMemberSessionId('folder')
  await entered.promise
  f.service.deleting('new')
  loading.resolve([entry('old', 'folder', 1), entry('new', 'folder', 2)])
  assert.equal((await resolved).sessionId, 'old')
  assert.equal((await f.service.resolveHookMemberSessionId('new')).found, false)
  f.service.saved('new', snapshot('folder', 5))
  assert.equal((await f.service.resolveHookMemberSessionId('folder')).sessionId, 'new')
})

void test('a failed index read can be retried', async () => {
  const f = fixture()
  f.options.loadAllSessions = async () => {
    throw new Error('read failed')
  }
  await assert.rejects(f.service.resolveHookMemberSessionId('old'), /read failed/)
  f.options.loadAllSessions = async () => [entry('old', 'folder', 1)]
  assert.equal((await f.service.resolveHookMemberSessionId('old')).found, true)
})

void test('catalog and transcript do not expose deleted sessions from stale disk entries', async () => {
  const f = fixture()
  f.service.deleting('new')
  const catalog = await f.service.handleListHookSessions()
  assert.deepEqual(
    catalog.folders[0]?.members.map((member) => member.sessionId),
    ['old']
  )
  assert.deepEqual(await f.service.handleLoadSessionTranscript({ sessionId: 'new' }), {
    found: false,
    sessionId: 'new',
  })
})

void test('debug read finishing after deletion does not expose the deleted session', async () => {
  const f = fixture()
  const entered = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  const load = f.options.loadAllSessions
  f.options.loadAllSessions = async () => {
    entered.resolve()
    await gate.promise
    return load()
  }
  const reading = f.service.handleLoadSessionDebug({ sessionId: 'new' })
  await entered.promise
  f.service.deleting('new')
  gate.resolve()
  assert.deepEqual(await reading, { found: false, sessionId: 'new' })
})

void test('malformed JSON is skipped in catalog and returned as a transcript parse error', async () => {
  const f = fixture()
  f.options.loadAllSessions = async () => [
    { sessionId: 'bad', data: '{' },
    entry('good', 'folder', 1),
  ]
  assert.deepEqual(
    (await f.service.handleListHookSessions()).folders[0]?.members.map(
      (member) => member.sessionId
    ),
    ['good']
  )
  assert.deepEqual(await f.service.handleLoadSessionTranscript({ sessionId: 'bad' }), {
    found: false,
    sessionId: 'bad',
    error: 'session_data_parse_failed',
  })
})

void test('catalog filters deleted registry members while preserving unsaved members and fresh selection', async () => {
  const f = fixture()
  f.options.loadFolderRegistry = async () => ({
    version: 1,
    activeFolderId: 'folder',
    updatedAt: 5,
    folders: [
      {
        id: 'folder',
        title: 'Group',
        titleManuallyEdited: false,
        isPinned: false,
        sidebarOrder: null,
        createdAt: 0,
        updatedAt: 5,
        memberSessionIds: ['old', 'new', 'unsaved'],
        activeMemberSessionId: 'new',
      },
    ],
  })
  f.service.deleting('new')
  const catalog = await f.service.handleListHookSessions()
  assert.deepEqual(
    catalog.folders[0]?.members.map((member) => member.sessionId),
    ['unsaved', 'old']
  )
  assert.equal(catalog.folders[0]?.activeMemberSessionId, 'unsaved')
  assert.equal(catalog.folders[0]?.members[0]?.messageCount, 0)
})
