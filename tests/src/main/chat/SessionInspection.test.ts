import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  type ChatSessionStateDiskEntry,
  type ChatSessionStateSaveSnapshot,
  ChatSessionStorageVersion,
} from '@velaros/ipc'
import type { ChatFolderRegistrySnapshot } from '@velaros/ipc/protocol'

import {
  type SessionInspectionOptions,
  SessionInspectionService,
} from '@main/application/services/SessionInspectionService'

function snapshot(folderId: Nullable<string>, updatedAt: number): ChatSessionStateSaveSnapshot {
  return {
    version: ChatSessionStorageVersion,
    session: { folderId, updatedAt },
    timeline: { key: 'branch:main', messages: [], messagePaging: null },
    payloads: {},
    workerThreads: [],
  }
}
function entry(
  sessionId: string,
  folderId: Nullable<string>,
  updatedAt: number
): ChatSessionStateDiskEntry {
  return { sessionId, data: JSON.stringify(snapshot(folderId, updatedAt).session), payloads: {} }
}
function fixture() {
  const registry: ChatFolderRegistrySnapshot = {
    version: 3,
    activeSessionId: 'new',
    updatedAt: 1,
    folders: [
      {
        id: 'folder',
        title: 'Group',
        isPinned: false,
        sidebarOrder: null,
        createdAt: 1,
        updatedAt: 1,
        memberSessionIds: ['old', 'new', 'unsaved'],
      },
    ],
  }
  const options: SessionInspectionOptions = {
    analytics: { recordSessionSaved: () => {}, markSessionLoaded: () => {} },
    recordHistoryEvent: () => {},
    loadSession: async (id) =>
      [entry('old', 'folder', 1), entry('new', 'folder', 2)].find(
        (item) => item.sessionId === id
      ) ?? null,
    loadAllSessions: async () => [entry('old', 'folder', 1), entry('new', 'folder', 2)],
    loadFolderRegistry: async () => registry,
  }
  return { registry, options, service: new SessionInspectionService(options) }
}

void test('addressing only accepts actual session IDs and never resolves a folder to a member', async () => {
  const f = fixture()
  assert.deepEqual(await f.service.resolveHookMemberSessionId(' old '), {
    sessionId: 'old',
    found: true,
  })
  assert.deepEqual(await f.service.resolveHookMemberSessionId('folder'), {
    sessionId: 'folder',
    found: false,
  })
  f.service.saved('new', snapshot('folder', 100))
  assert.equal((await f.service.resolveHookMemberSessionId('folder')).found, false)
  assert.equal((await f.service.resolveHookMemberSessionId('unsaved')).found, false)
})

void test('concurrent index reads share storage and committed saves win over the earlier snapshot', async () => {
  const f = fixture()
  const loading = Promise.withResolvers<ChatSessionStateDiskEntry[]>()
  const entered = Promise.withResolvers<void>()
  let reads = 0
  f.options.loadAllSessions = () => {
    reads++
    entered.resolve()
    return loading.promise
  }
  const first = f.service.resolveHookMemberSessionId('created')
  const second = f.service.resolveHookMemberSessionId('old')
  await entered.promise
  f.service.saved('created', snapshot(null, 4))
  loading.resolve([entry('old', 'folder', 1)])
  assert.deepEqual(await first, { sessionId: 'created', found: true })
  assert.deepEqual(await second, { sessionId: 'old', found: true })
  assert.equal(reads, 1)
})

void test('a save during storage lookup is retained and unknown IDs do not rescan', async () => {
  const f = fixture()
  let reads = 0
  f.options.loadAllSessions = async () => {
    reads++
    f.service.saved('created', snapshot(null, 4))
    return [entry('old', 'folder', 1)]
  }
  assert.equal((await f.service.resolveHookMemberSessionId('created')).found, true)
  assert.equal((await f.service.resolveHookMemberSessionId('missing')).found, false)
  assert.equal(reads, 1)
})

void test('deletion survives an in-flight stale load and a later committed save restores the identity', async () => {
  const f = fixture()
  const loading = Promise.withResolvers<ChatSessionStateDiskEntry[]>()
  const entered = Promise.withResolvers<void>()
  f.options.loadAllSessions = () => {
    entered.resolve()
    return loading.promise
  }
  const resolved = f.service.resolveHookMemberSessionId('new')
  await entered.promise
  f.service.deleting('new')
  loading.resolve([entry('new', 'folder', 2)])
  assert.equal((await resolved).found, false)
  f.service.saved('new', snapshot('folder', 5))
  assert.equal((await f.service.resolveHookMemberSessionId('new')).found, true)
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

void test('catalog includes standalone and grouped real sessions, never fabricates registered members', async () => {
  const f = fixture()
  f.options.loadAllSessions = async () => [
    entry('root', null, 3),
    entry('old', 'folder', 1),
    entry('new', 'folder', 2),
    {
      sessionId: 'archived',
      data: JSON.stringify({ folderId: 'folder', archivedAt: 0 }),
      payloads: {},
    },
  ]
  f.service.deleting('new')
  const catalog = await f.service.handleListHookSessions()
  assert.deepEqual(
    catalog.sessions.map(({ sessionId }) => sessionId),
    ['root']
  )
  assert.deepEqual(
    catalog.folders[0]?.members.map(({ sessionId }) => sessionId),
    ['old']
  )
  assert.deepEqual(await f.service.handleLoadSessionTranscript({ sessionId: 'new' }), {
    found: false,
    sessionId: 'new',
  })
})

void test('debug completing after deletion does not expose deleted session data', async () => {
  const f = fixture()
  const entered = Promise.withResolvers<void>()
  const ready = Promise.withResolvers<void>()
  const load = f.options.loadSession
  f.options.loadSession = async (id) => {
    entered.resolve()
    await ready.promise
    return load(id)
  }
  const reading = f.service.handleLoadSessionDebug({ sessionId: 'new' })
  await entered.promise
  f.service.deleting('new')
  ready.resolve()
  assert.deepEqual(await reading, { found: false, sessionId: 'new' })
})

void test('debug and transcript read only their actual session and observe later saves', async () => {
  const f = fixture()
  let title = 'before'
  const reads: string[] = []
  f.options.loadAllSessions = async () => {
    throw new Error('single-session reads must not scan')
  }
  f.options.loadSession = async (sessionId) => {
    reads.push(sessionId)
    return { sessionId, data: JSON.stringify({ title, messages: [] }), payloads: {} }
  }
  assert.equal((await f.service.handleLoadSessionDebug({ sessionId: 'new' })).found, true)
  assert.equal((await f.service.handleLoadSessionTranscript({ sessionId: 'new' })).title, 'before')
  title = 'after'
  assert.equal((await f.service.handleLoadSessionTranscript({ sessionId: 'new' })).title, 'after')
  assert.deepEqual(reads, ['new', 'new', 'new'])
})

void test('malformed records cannot appear as actual sessions', async () => {
  for (const data of ['{', 'null', '42', '[]']) {
    const f = fixture()
    f.options.loadAllSessions = async () => [
      { sessionId: 'bad', data, payloads: {} },
      entry('good', 'folder', 1),
    ]
    f.options.loadSession = async () => ({ sessionId: 'bad', data, payloads: {} })
    assert.deepEqual(
      (await f.service.handleListHookSessions()).folders[0]?.members.map(
        ({ sessionId }) => sessionId
      ),
      ['good']
    )
    assert.deepEqual(await f.service.handleLoadSessionTranscript({ sessionId: 'bad' }), {
      found: false,
      sessionId: 'bad',
      error: 'session_data_parse_failed',
    })
    assert.equal((await f.service.resolveHookMemberSessionId('bad')).found, false)
  }
})
