import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  branchTimelineKey,
  type ChatPersistedMessageEnvelope,
  type ChatSessionStateSaveSnapshot,
  ChatSessionStorageVersion,
  DEFAULT_ACTIVE_BRANCH_ID,
} from '@velaros/ipc'
import type { ChatFolderRegistrySnapshot } from '@velaros/ipc/protocol'

import { HistoryService } from '@main/application/services/HistoryService'
import { SessionSearchService } from '@main/application/services/SessionSearchService'
import { ChatFolderRegistryStore } from '@main/application/state/ChatFolderRegistryStore'
import { ChatPayloadStore } from '@main/application/state/ChatPayloadStore'
import { ChatStateStore } from '@main/application/state/ChatStateStore'
import { ChatSessionStateFileName } from '@main/utils/history'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-chat-history-'))
  const members = join(root, 'sessions')
  const partitions = [join(root, 'ledger'), join(root, 'trace')]
  const pathOf = (sessionId: string) => join(members, sessionId, 'archive')
  const sidePaths = (sessionId: string) =>
    partitions.map((path) => join(path, `${sessionId}.jsonl`))
  const paths = {
    getSessionArchivePath: pathOf,
    getMemberSessionPath: (id: string) => join(members, id),
    getChatSessionsPath: () => members,
  }
  const state = new ChatStateStore({
    paths,
    sidePartitionPaths: sidePaths,
    sidePartitionDirectories: () => partitions,
    isTurnInput: (message) =>
      message.role === 'user' &&
      (message as ChatPersistedMessageEnvelope & { conversationKind?: string }).conversationKind ===
        'turn-input',
  })
  const folderPath = join(root, 'folders.json')
  return {
    root,
    paths,
    state,
    members,
    pathOf,
    sidePaths,
    folderPath,
    folders: new ChatFolderRegistryStore(() => folderPath),
    dispose: () => rm(root, { recursive: true, force: true }),
  }
}

function message(index: number) {
  return {
    id: `m-${index}`,
    role: index % 5 === 0 || index === 89 ? 'user' : 'assistant',
    conversationKind:
      index % 5 === 0 ? 'turn-input' : index === 89 ? 'run-guidance' : 'assistant-output',
    timestamp: index,
    blocks: [{ type: 'future-product-block', payload: { index, value: 'original' } }],
  }
}

function snapshot(count: number): ChatSessionStateSaveSnapshot {
  return {
    version: ChatSessionStorageVersion,
    session: {
      id: 'ignored-client-id',
      title: 'original',
      activeBranchId: DEFAULT_ACTIVE_BRANCH_ID,
    },
    timelines: [
      {
        key: branchTimelineKey(DEFAULT_ACTIVE_BRANCH_ID),
        messages: Array.from({ length: count }, (_, index) => message(index)),
      },
    ],
    workerThreads: [
      { threadId: 'worker', title: 'details', messages: [{ text: 'worker history' }] },
    ],
  }
}

function folderSnapshot(): ChatFolderRegistrySnapshot {
  return {
    version: 1,
    activeFolderId: 'folder',
    updatedAt: 1,
    folders: [
      {
        id: 'folder',
        title: 'original',
        titleManuallyEdited: false,
        isPinned: false,
        sidebarOrder: 1,
        archivedAt: null,
        createdAt: 1,
        updatedAt: 1,
        memberSessionIds: ['session'],
        activeMemberSessionId: 'session',
      },
    ],
  }
}

void test('chunked history preserves opaque product fields and pages at injected turn boundaries', async () => {
  const f = await fixture()
  try {
    const input = snapshot(180)
    assert.deepEqual(await f.state.saveSession('session', input), { status: 'committed' })
    assert.deepEqual(await f.state.loadSessionMessages('session'), input.timelines[0].messages)
    const [entry] = await f.state.loadAllSessions()
    const restored = JSON.parse(entry.data)
    assert.equal(restored.id, 'session')
    assert.equal(restored.messages.length, 60)
    assert.equal(restored.messagePaging.loadedFromIndex, 120)
    assert.deepEqual(restored.messages[0], message(120))
    assert.deepEqual(restored.workerThreads[0].messages, [])
    const detail = await f.state.loadWorkerThreadDetail('session', 'worker')
    assert.deepEqual(detail?.messages, [{ text: 'worker history' }])
    const older = await f.state.loadOlderMessages('session', 120, 31)
    assert.equal(older.loadedFromIndex, 90)
    assert.equal(older.hasMore, true)
    assert.deepEqual(older.messages, input.timelines[0].messages.slice(90, 120))
  } finally {
    await f.dispose()
  }
})

void test('single-session inspection reads fresh history without enumerating other sessions', async () => {
  const f = await fixture()
  try {
    const input = snapshot(180)
    await f.state.saveSession('target', input)
    await f.state.saveSession('unrelated', snapshot(1))
    const expected = (await f.state.loadAllSessions()).find((item) => item.sessionId === 'target')
    f.paths.getChatSessionsPath = () => {
      throw new Error('single-session reads must not enumerate the archive catalog')
    }
    assert.deepEqual(await f.state.loadSession('target'), expected)
    assert.equal(await f.state.loadSession('missing'), null)
    await f.state.saveSession('target', {
      ...input,
      session: { ...input.session, title: 'updated' },
    })
    const updated = await f.state.loadSession('target')
    assert.equal(JSON.parse(updated!.data).title, 'updated')
  } finally {
    await f.dispose()
  }
})

void test('saving summary-only workers preserves their stored execution history in both save paths', async () => {
  const f = await fixture()
  try {
    const input = snapshot(1)
    await f.state.saveSession('session', input)
    const summary = {
      ...input,
      workerThreads: [{ threadId: 'worker', title: 'updated title', messages: [] }],
    }
    await f.state.saveSession('session', summary)
    const detail = await f.state.loadWorkerThreadDetail('session', 'worker')
    assert.equal(detail?.title, 'updated title')
    assert.deepEqual(detail?.messages, [{ text: 'worker history' }])
    f.state.saveSessionSync('session', {
      ...summary,
      session: { ...summary.session, title: 'closed' },
    })
    assert.deepEqual((await f.state.loadWorkerThreadDetail('session', 'worker'))?.messages, [
      { text: 'worker history' },
    ])
    await f.state.saveSession('session', { ...input, workerThreads: [] })
    assert.equal(await f.state.loadWorkerThreadDetail('session', 'worker'), null)
  } finally {
    await f.dispose()
  }
})

void test('a saved manifest drops the branch model and execution graph older versions wrote', async () => {
  const f = await fixture()
  try {
    const input = snapshot(3)
    input.session = {
      ...input.session,
      branches: [],
      headSnapshot: null,
      executionGraph: { nodes: [] },
    }
    assert.deepEqual(await f.state.saveSession('session', input), { status: 'committed' })
    const manifest = JSON.parse(
      await readFile(join(f.pathOf('session'), ChatSessionStateFileName), 'utf8')
    )
    const [entry] = await f.state.loadAllSessions()
    const restored = JSON.parse(entry.data)
    for (const retired of ['branches', 'headSnapshot', 'executionGraph']) {
      assert.equal(retired in manifest.session, false, retired)
      assert.equal(retired in restored, false, retired)
    }
    assert.equal(restored.title, 'original')
  } finally {
    await f.dispose()
  }
})

void test('partial saves preserve the unseen prefix and an empty snapshot never wipes saved history', async () => {
  const f = await fixture()
  try {
    const initial = snapshot(180)
    await f.state.saveSession('session', initial)
    const tail = Array.from({ length: 20 }, (_, index) => ({
      ...message(index + 160),
      revised: true,
    }))
    const next = snapshot(0)
    next.timelines[0] = {
      key: branchTimelineKey('main'),
      messages: tail,
      messagePaging: { loadedFromIndex: 160, totalCount: 180 },
    }
    await f.state.saveSession('session', next)
    assert.deepEqual(await f.state.loadSessionMessages('session'), [
      ...initial.timelines[0].messages.slice(0, 160),
      ...tail,
    ])
    // 时间线没有缩短的路径：一份空快照不能覆盖掉已经存下的消息。
    assert.deepEqual(f.state.saveSessionSync('session', snapshot(0)), {
      status: 'not-committed',
      reason: 'not-applied',
    })
    assert.equal((await f.state.loadSessionMessages('session')).length, 180)
  } finally {
    await f.dispose()
  }
})

void test('accepted snapshots are isolated from producer mutation while waiting for disk', async () => {
  const f = await fixture()
  try {
    const input = snapshot(1)
    const accepted = f.state.saveSession('session', input)
    input.session.title = 'mutated'
    input.timelines[0].messages[0].blocks.length = 0
    await accepted
    const [entry] = await f.state.loadAllSessions()
    const stored = JSON.parse(entry.data)
    assert.equal(stored.title, 'original')
    assert.deepEqual(stored.messages[0], message(0))
    const groups = folderSnapshot()
    const grouping = f.folders.save(groups)
    groups.folders[0].title = 'mutated'
    groups.folders[0].memberSessionIds.push('other')
    await grouping
    assert.equal((await f.folders.load())?.folders[0].title, 'original')
    assert.deepEqual((await f.folders.load())?.folders[0].memberSessionIds, ['session'])
  } finally {
    await f.dispose()
  }
})

void test('an unreadable or corrupt existing manifest cannot be overwritten by either save path', async () => {
  const f = await fixture()
  try {
    await f.state.saveSession('session', snapshot(4))
    const path = join(f.pathOf('session'), ChatSessionStateFileName)
    await writeFile(path, '{broken manifest')
    await assert.rejects(f.state.saveSession('session', snapshot(1)), {
      code: 'STORAGE_READ_FAILED',
    })
    assert.throws(() => f.state.saveSessionSync('session', snapshot(1)), {
      code: 'STORAGE_READ_FAILED',
    })
    assert.equal(await readFile(path, 'utf8'), '{broken manifest')
    await rm(path)
    await mkdir(path)
    await assert.rejects(f.state.saveSession('session', snapshot(1)), {
      code: 'STORAGE_READ_FAILED',
    })
    assert.throws(() => f.state.saveSessionSync('session', snapshot(1)), {
      code: 'STORAGE_READ_FAILED',
    })
    assert.equal((await stat(path)).isDirectory(), true)
  } finally {
    await f.dispose()
  }
})

void test('deleting queued history seals writes and subsequent reads never create a member directory', async () => {
  const f = await fixture()
  try {
    const accepted = f.state.saveSession('session', snapshot(10))
    await f.state.deleteSession('session')
    assert.equal((await accepted).status, 'not-committed')
    assert.equal((await f.state.saveSession('session', snapshot(1))).status, 'not-committed')
    assert.throws(() => f.state.saveSessionSync('session', snapshot(1)))
    assert.deepEqual(await f.state.loadSessionMessages('session'), [])
    assert.equal(await f.state.loadWorkerThreadDetail('session', 'worker'), null)
    assert.deepEqual((await f.state.loadOlderMessages('session', 5, 5)).messages, [])
    await assert.rejects(stat(join(f.members, 'session')), { code: 'ENOENT' })
  } finally {
    await f.dispose()
  }
})

void test('partition deletion awaits every path before reporting a failed partition', async () => {
  const f = await fixture()
  try {
    await f.state.saveSession('session', snapshot(3))
    const [blocked, healthy] = f.sidePaths('session')
    await mkdir(blocked, { recursive: true })
    await mkdir(join(healthy, '..'), { recursive: true })
    await writeFile(healthy, 'private trace')
    await assert.rejects(f.state.deleteSession('session'), AggregateError)
    await assert.rejects(stat(join(f.members, 'session')), { code: 'ENOENT' })
    await assert.rejects(stat(healthy), { code: 'ENOENT' })
    assert.equal((await stat(blocked)).isDirectory(), true)
  } finally {
    await f.dispose()
  }
})

void test('missing group data is empty while unreadable or corrupt data rejects without touching the file', async () => {
  const f = await fixture()
  try {
    assert.equal(await f.folders.load(), null)
    await mkdir(f.folderPath)
    await assert.rejects(f.folders.load(), { code: 'EISDIR' })
    await rm(f.folderPath, { recursive: true })
    await writeFile(f.folderPath, '{broken groups')
    await assert.rejects(f.folders.load(), SyntaxError)
    assert.equal(await readFile(f.folderPath, 'utf8'), '{broken groups')
  } finally {
    await f.dispose()
  }
})

void test('search reads the complete timeline and observes async, sync, folder and delete commits immediately', async () => {
  const f = await fixture()
  const search = new SessionSearchService({ state: f.state, folders: f.folders })
  try {
    const input = snapshot(180)
    input.timelines[0].messages[0].blocks = [{ type: 'text', text: 'early_unique_token' }]
    input.timelines[0].messages[179].blocks = [{ type: 'text', text: 'last_unique_token' }]
    await f.state.saveSession('session', input)
    const early = await search.searchSessions({ query: 'early_unique_token' })
    assert.equal(early.groups[0].matches[0].messageIndex, 0)
    assert.equal(
      (await search.searchSessions({ query: 'last_unique_token' })).groups[0].matches[0]
        .messageIndex,
      179
    )
    const folders = folderSnapshot()
    folders.folders[0].title = 'canonical title'
    await f.folders.save(folders)
    assert.equal(
      (await search.searchSessions({ query: 'canonical title' })).groups[0].folderId,
      'folder'
    )
    folders.folders[0].title = 'renamed title'
    f.folders.saveSync(folders)
    assert.equal((await search.searchSessions({ query: 'canonical title' })).groups.length, 0)
    assert.equal(
      (await search.searchSessions({ query: 'renamed title' })).groups[0].title,
      'renamed title'
    )
    input.timelines[0].messages[0].blocks = [{ type: 'text', text: 'revised_unique_token' }]
    await f.state.saveSession('session', input)
    assert.equal((await search.searchSessions({ query: 'early_unique_token' })).groups.length, 0)
    assert.equal((await search.searchSessions({ query: 'revised_unique_token' })).groups.length, 1)
    input.timelines[0].messages[0].blocks = [{ type: 'text', text: 'synced_unique_token' }]
    f.state.saveSessionSync('session', input)
    assert.equal((await search.searchSessions({ query: 'revised_unique_token' })).groups.length, 0)
    assert.equal((await search.searchSessions({ query: 'synced_unique_token' })).groups.length, 1)
    await f.state.deleteSession('session')
    assert.deepEqual((await search.searchSessions({ query: 'synced_unique_token' })).groups, [])
  } finally {
    await f.dispose()
  }
})

void test('history service commits real snapshots before acknowledging and deletes all owned files', async () => {
  const f = await fixture()
  const payloads = new ChatPayloadStore({
    resolveArchivePath: f.pathOf,
    compactToolResult: (value) => value,
    preserveRuntimePayloads: (_existing, next) => next,
  })
  const input = snapshot(180)
  input.session.streamRecoveryCheckpoint = { version: 1, sequence: 12 }
  const service = new HistoryService({
    state: f.state,
    payloads,
    folders: f.folders,
    recovery: {
      acknowledge: async (id, sequence) => {
        assert.equal(sequence, 12)
        const entries = await f.state.loadAllSessions()
        assert.equal(entries[0].sessionId, id)
        assert.equal(JSON.parse(entries[0].data).title, 'original')
      },
      closeSession: async () => {},
      flush: async () => {},
    },
    stopSession: async () => {},
    observers: [],
  })
  try {
    const saving = service.saveSession({ sessionId: 'session', snapshot: input })
    input.session.title = 'mutated after admission'
    input.session.streamRecoveryCheckpoint = { version: 1, sequence: 999 }
    await saving
    await service.deleteSession('session')
    await assert.rejects(stat(f.pathOf('session')), { code: 'ENOENT' })
    assert.deepEqual(await f.state.loadAllSessions(), [])
  } finally {
    await service.close()
    await f.dispose()
  }
})
