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

function snapshot(
  folderId: string,
  updatedAt: number,
  space = 'project'
): ChatSessionStateSaveSnapshot {
  return {
    version: ChatSessionStorageVersion,
    session: { folderId, updatedAt, space },
    timeline: { key: 'branch:main', messages: [], messagePaging: null },
    payloads: {},
    workerThreads: [],
  }
}

function entry(id: string, folderId: string, updatedAt: number): ChatSessionStateDiskEntry {
  return {
    sessionId: id,
    data: JSON.stringify(snapshot(folderId, updatedAt).session),
    payloads: {},
  }
}

function fixture() {
  const registry: ChatFolderRegistrySnapshot = {
    version: 1,
    activeFolderId: 'folder',
    updatedAt: 1,
    folders: [
      {
        id: 'folder',
        title: 'Group',
        titleManuallyEdited: false,
        isPinned: false,
        sidebarOrder: null,
        createdAt: 1,
        updatedAt: 1,
        memberSessionIds: ['old', 'new'],
        activeMemberSessionId: 'new',
      },
    ],
  }
  const options: SessionInspectionOptions = {
    analytics: { recordSessionSaved: () => {}, markSessionLoaded: () => {} },
    recordHistoryEvent: () => {},
    loadSession: async (sessionId) =>
      [entry('old', 'folder', 1), entry('new', 'folder', 2)].find(
        (item) => item.sessionId === sessionId
      ) ?? null,
    loadAllSessions: async () => [entry('old', 'folder', 1), entry('new', 'folder', 2)],
    loadFolderRegistry: async () => registry,
  }
  return {
    options,
    registry,
    service: new SessionInspectionService(options),
    select: (id: string) => {
      registry.folders[0]!.activeMemberSessionId = id
    },
  }
}

void test('session addressing prefers exact member and follows explicit group selection', async () => {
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
  assert.equal((await f.service.resolveHookMemberSessionId('folder')).sessionId, 'new')
  f.select('old')
  assert.deepEqual(await f.service.resolveHookMemberSessionId('folder'), {
    sessionId: 'old',
    found: true,
  })
})

void test('concurrent index readers share a load and committed save wins over its old snapshot', async () => {
  const f = fixture()
  f.select('old')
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
  f.select('old')
  f.options.loadAllSessions = async () => {
    f.service.saved('old', snapshot('folder', 4))
    return [entry('old', 'folder', 1), entry('new', 'folder', 2)]
  }
  assert.equal((await f.service.resolveHookMemberSessionId('folder')).sessionId, 'old')
})

void test('deletion during load survives stale reloads and a later committed save restores it', async () => {
  const f = fixture()
  f.select('old')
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
  f.select('new')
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
  const load = f.options.loadSession
  f.options.loadSession = async (sessionId) => {
    entered.resolve()
    await gate.promise
    return load(sessionId)
  }
  const reading = f.service.handleLoadSessionDebug({ sessionId: 'new' })
  await entered.promise
  f.service.deleting('new')
  gate.resolve()
  assert.deepEqual(await reading, { found: false, sessionId: 'new' })
})

void test('debug and transcript read only the requested session and see subsequent saves', async () => {
  const f = fixture()
  const reads: string[] = []
  let title = 'before'
  f.options.loadAllSessions = async () => {
    throw new Error('single-session inspection must not scan the archive catalog')
  }
  f.options.loadSession = async (sessionId) => {
    reads.push(sessionId)
    if (sessionId !== 'new') return null
    return {
      sessionId,
      data: JSON.stringify({ title, space: 'project', messages: [] }),
      payloads: {},
    }
  }
  assert.equal(
    (await f.service.handleLoadSessionDebug({ sessionId: ' new ', full: true })).found,
    true
  )
  assert.equal((await f.service.handleLoadSessionTranscript({ sessionId: 'new' })).title, 'before')
  title = 'after'
  assert.equal((await f.service.handleLoadSessionTranscript({ sessionId: 'new' })).title, 'after')
  assert.deepEqual(await f.service.handleLoadSessionDebug({ sessionId: 'missing' }), {
    found: false,
    sessionId: 'missing',
  })
  assert.deepEqual(reads, ['new', 'new', 'new', 'missing'])
})

void test('malformed JSON and non-object data cannot masquerade as existing sessions', async () => {
  for (const data of ['{', 'null', '42', '[]']) {
    const f = fixture()
    f.options.loadAllSessions = async () => [
      { sessionId: 'bad', data, payloads: {} },
      entry('good', 'folder', 1),
    ]
    f.options.loadSession = async () => ({ sessionId: 'bad', data, payloads: {} })
    assert.deepEqual(
      (await f.service.handleListHookSessions()).folders[0]?.members
        .filter((member) => member.space !== null)
        .map((member) => member.sessionId),
      ['good']
    )
    assert.deepEqual(await f.service.handleLoadSessionTranscript({ sessionId: 'bad' }), {
      found: false,
      sessionId: 'bad',
      error: 'session_data_parse_failed',
    })
    assert.deepEqual(await f.service.resolveHookMemberSessionId('bad'), {
      sessionId: 'bad',
      found: false,
    })
  }
})

void test('catalog preserves unsaved members without inventing a replacement for a deleted selection', async () => {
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
  assert.equal(catalog.folders[0]?.activeMemberSessionId, '')
  assert.equal(catalog.folders[0]?.members[0]?.messageCount, 0)
})

void test('catalog and routing keep the selected member even when another member is newer', async () => {
  const f = fixture()
  f.select('old')
  f.registry.folders[0]!.updatedAt = 0
  f.service.saved('new', snapshot('folder', 100))
  assert.equal((await f.service.handleListHookSessions()).folders[0]?.activeMemberSessionId, 'old')
  assert.equal((await f.service.resolveHookMemberSessionId('folder')).sessionId, 'old')
  assert.equal((await f.service.resolveHookMemberSessionId('new')).sessionId, 'new')
})

void test('a group without a selected available member fails instead of choosing another member', async () => {
  for (const selected of ['', 'missing', 'unsaved']) {
    const f = fixture()
    f.registry.folders[0]!.memberSessionIds.push('unsaved')
    f.select(selected)
    await assert.rejects(f.service.resolveHookMemberSessionId('folder'), { code: 'NOT_FOUND' })
    assert.equal((await f.service.resolveHookMemberSessionId('old')).sessionId, 'old')
  }
})

void test('unrecognized IDs do not rescan the archive and committed saves update the index', async () => {
  const f = fixture()
  let reads = 0
  f.options.loadAllSessions = async () => {
    reads++
    return [entry('old', 'folder', 1), entry('new', 'folder', 2)]
  }
  for (const sessionId of ['missing-a', 'missing-b'])
    assert.deepEqual(await f.service.resolveHookMemberSessionId(sessionId), {
      sessionId,
      found: false,
    })
  f.registry.folders[0]!.memberSessionIds.push('created')
  f.select('created')
  f.service.saved('created', snapshot('folder', 3))
  assert.equal((await f.service.resolveHookMemberSessionId('folder')).sessionId, 'created')
  assert.equal(reads, 1)
})

void test('deleting the selection during registry lookup cannot route to another member', async () => {
  const f = fixture()
  f.options.loadFolderRegistry = async () => {
    f.service.deleting('new')
    return f.registry
  }
  await assert.rejects(f.service.resolveHookMemberSessionId('folder'), { code: 'NOT_FOUND' })
  assert.equal((await f.service.handleListHookSessions()).folders[0]?.activeMemberSessionId, '')
})

void test('a group cannot select a member owned by another group', async () => {
  const f = fixture()
  f.registry.folders[0]!.memberSessionIds.push('foreign')
  f.select('foreign')
  f.options.loadAllSessions = async () => [entry('foreign', 'other-folder', 1)]
  await assert.rejects(f.service.resolveHookMemberSessionId('folder'), { code: 'NOT_FOUND' })
  assert.equal((await f.service.resolveHookMemberSessionId('foreign')).sessionId, 'foreign')
})
