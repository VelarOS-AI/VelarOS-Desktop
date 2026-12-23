import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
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
import { ChatStateStore } from '@main/application/state/ChatStateStore'
import type { SessionManifest } from '@main/domain/types/HistoryTypes'
import {
  ChatSessionStateFileName,
  getChunkPath,
  getMessagePayloadPath,
  getWorkerThreadDetailPath,
} from '@main/utils/history'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-chat-history-'))
  const members = join(root, 'sessions')
  const pathOf = (sessionId: string) => join(members, sessionId, 'archive')
  const paths = {
    getSessionArchivePath: pathOf,
    getSessionPath: (id: string) => join(members, id),
    getChatSessionsPath: () => members,
  }
  const state = new ChatStateStore({
    paths,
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

function workerMessage() {
  return {
    id: 'worker-message',
    role: 'assistant',
    timestamp: 1,
    blocks: [{ type: 'text', text: 'worker history' }],
  }
}

async function allMessages(state: ChatStateStore, sessionId: string) {
  return (
    await state.loadOlderMessages(sessionId, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)
  ).messages
}

async function manifestOf(dir: string): Promise<SessionManifest> {
  return JSON.parse(await readFile(join(dir, ChatSessionStateFileName), 'utf8'))
}

async function detailPathOf(dir: string) {
  return getWorkerThreadDetailPath(dir, (await manifestOf(dir)).workerThreads[0]!.detailRef)
}

function snapshot(count: number): ChatSessionStateSaveSnapshot {
  return {
    version: ChatSessionStorageVersion,
    session: {
      id: 'ignored-client-id',
      title: 'original',
      activeBranchId: DEFAULT_ACTIVE_BRANCH_ID,
    },
    timeline: {
      key: branchTimelineKey(DEFAULT_ACTIVE_BRANCH_ID),
      messages: Array.from({ length: count }, (_, index) => message(index)),
      messagePaging: null,
    },
    payloads: {},
    workerThreads: [{ threadId: 'worker', title: 'details', messages: [workerMessage()] }],
  }
}

function folderSnapshot(): ChatFolderRegistrySnapshot {
  return {
    version: 3,
    activeSessionId: 'session',
    updatedAt: 1,
    folders: [
      {
        id: 'folder',
        title: 'original',
        isPinned: false,
        sidebarOrder: 1,
        archivedAt: null,
        createdAt: 1,
        updatedAt: 1,
        memberSessionIds: ['session'],
      },
    ],
  }
}

void test('chunked history preserves opaque product fields and pages at injected turn boundaries', async () => {
  const f = await fixture()
  try {
    const input = snapshot(180)
    assert.deepEqual(await f.state.saveSession('session', input), { status: 'committed' })
    assert.deepEqual(await allMessages(f.state, 'session'), input.timeline.messages)
    const [entry] = await f.state.loadAllSessions()
    const restored = JSON.parse(entry.data)
    assert.equal(restored.id, 'session')
    assert.equal(restored.messages.length, 60)
    assert.equal(restored.messagePaging.loadedFromIndex, 120)
    assert.deepEqual(restored.messages[0], message(120))
    assert.deepEqual(restored.workerThreads[0].messages, [])
    const detail = await f.state.loadWorkerThreadDetail('session', 'worker')
    assert.deepEqual(detail.workerThread?.messages, [workerMessage()])
    const older = await f.state.loadOlderMessages('session', 120, 31)
    assert.equal(older.loadedFromIndex, 90)
    assert.equal(older.hasMore, true)
    assert.deepEqual(older.messages, input.timeline.messages.slice(90, 120))
  } finally {
    await f.dispose()
  }
})

void test('conversation branches retain sliced history and share files through nested forks and source deletion', async () => {
  const f = await fixture()
  try {
    const source = snapshot(150)
    const sourceMarkers = [
      { messageId: 'm-91', status: 'completed', timestamp: 92 },
      { messageId: 'm-141', status: 'completed', timestamp: 142 },
    ]
    source.session.messageRunMarkers = sourceMarkers
    source.payloads = {
      'm-91': 'visible payload',
      'm-93': 'later payload',
      'worker-message': 'worker payload',
    }
    source.workerThreads[0]!.startedAt = 4
    source.workerThreads.push({ threadId: 'later', startedAt: 100, messages: [] })
    await f.state.saveSession('source', source)
    await assert.rejects(f.state.forkSession('source', 'm-90'))

    const first = await f.state.forkSession('source', 'm-91')
    const full = await allMessages(f.state, first.sessionId)
    assert.deepEqual(full, source.timeline.messages.slice(0, 92))
    assert.equal(first.payloads['m-91'], 'visible payload')
    assert.equal(first.payloads['m-93'], undefined)
    const branch = await manifestOf(f.pathOf(first.sessionId))
    const sourceRoot = await manifestOf(f.pathOf('source'))
    assert.equal(branch.timeline.chunks.at(-1)?.end, 92)
    assert.equal(branch.timeline.chunks.at(-1)?.inherited?.end, 128)
    assert.deepEqual(
      branch.workerThreads.map((thread) => thread.threadId),
      ['worker']
    )

    const originalChunk = sourceRoot.timeline.chunks[1]!
    const branchChunk = getChunkPath(
      f.pathOf(first.sessionId),
      branch.timeline.key,
      originalChunk.hash
    )
    const originalChunkPath = getChunkPath(
      f.pathOf('source'),
      branch.timeline.key,
      originalChunk.hash
    )
    assert.equal((await stat(branchChunk)).ino, (await stat(originalChunkPath)).ino)
    assert.equal((await stat(branchChunk)).nlink, 2)
    assert.equal((await stat(await detailPathOf(f.pathOf(first.sessionId)))).nlink, 2)
    assert.equal(
      (
        await stat(
          getMessagePayloadPath(
            f.pathOf(first.sessionId),
            (await readdir(join(f.pathOf(first.sessionId), 'payloads')))[0]!.slice(0, -5)
          )
        )
      ).nlink,
      2
    )

    const newMessage = { ...message(92), id: 'new-answer' }
    const tail = snapshot(0)
    tail.session.messageRunMarkers = [
      ...sourceMarkers.slice(0, 1),
      { messageId: newMessage.id, status: 'completed', timestamp: 155 },
    ]
    tail.workerThreads = []
    tail.timeline.messages = [newMessage]
    tail.timeline.messagePaging = { loadedFromIndex: 92, totalCount: 93 }
    f.state.saveSessionSync(first.sessionId, tail)
    assert.deepEqual(await allMessages(f.state, first.sessionId), [...full, newMessage])
    const nested = await f.state.forkSession(first.sessionId, newMessage.id)
    await f.state.deleteSession('source')
    await f.state.deleteSession(first.sessionId)
    assert.equal(
      (
        await stat(
          getChunkPath(f.pathOf(nested.sessionId), branch.timeline.key, originalChunk.hash)
        )
      ).nlink,
      1
    )
    assert.deepEqual(await allMessages(f.state, nested.sessionId), [...full, newMessage])
    assert.equal(
      (await f.state.loadWorkerThreadDetail(nested.sessionId, 'worker')).payloads['worker-message'],
      'worker payload'
    )

    const afterRestart = new ChatStateStore({ paths: f.paths, isTurnInput: () => false })
    const reloaded = await afterRestart.loadSession(nested.sessionId)
    assert.deepEqual(JSON.parse(reloaded!.data).forkOrigin, {
      sessionId: first.sessionId,
      messageId: newMessage.id,
    })
    assert.equal(await afterRestart.getForkMessageCount(nested.sessionId), 93)
    assert.deepEqual(
      (await afterRestart.loadOlderMessages(nested.sessionId, 92, 5)).messages,
      full.slice(87)
    )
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
    assert.equal(detail.workerThread?.title, 'updated title')
    assert.deepEqual(detail.workerThread?.messages, [workerMessage()])
    f.state.saveSessionSync('session', {
      ...summary,
      session: { ...summary.session, title: 'closed' },
    })
    assert.deepEqual(
      (await f.state.loadWorkerThreadDetail('session', 'worker')).workerThread?.messages,
      [workerMessage()]
    )
    await f.state.saveSession('session', { ...input, workerThreads: [] })
    assert.deepEqual(await f.state.loadWorkerThreadDetail('session', 'worker'), {
      workerThread: null,
      payloads: {},
    })
  } finally {
    await f.dispose()
  }
})

void test('both save paths update manifest worker summaries without rewriting immutable details', async () => {
  const f = await fixture()
  try {
    const input = snapshot(1)
    await f.state.saveSession('session', input)
    const indexPath = join(f.pathOf('session'), ChatSessionStateFileName)
    const detailPath = await detailPathOf(f.pathOf('session'))
    const detail = await readFile(detailPath, 'utf8')
    await utimes(detailPath, 1, 1)
    const detailModifiedAt = (await stat(detailPath)).mtimeMs
    for (const save of [
      () => f.state.saveSession('session', input),
      () => f.state.saveSessionSync('session', input),
    ]) {
      const index = JSON.parse(await readFile(indexPath, 'utf8'))
      index.workerThreads[0].summary.title = 'different index metadata'
      await writeFile(indexPath, JSON.stringify(index))
      assert.deepEqual(await save(), { status: 'committed' })
      const savedIndex = JSON.parse(await readFile(indexPath, 'utf8'))
      assert.equal(savedIndex.workerThreads[0].summary.title, 'details')
      assert.equal(Object.hasOwn(savedIndex.workerThreads[0], 'messages'), false)
      assert.equal(await readFile(detailPath, 'utf8'), detail)
      assert.equal((await stat(detailPath)).mtimeMs, detailModifiedAt)
    }
    assert.deepEqual(
      (await f.state.loadWorkerThreadDetail('session', 'worker')).workerThread?.messages,
      [workerMessage()]
    )
  } finally {
    await f.dispose()
  }
})

void test('malformed or duplicate worker inputs cannot be filtered into a destructive save', async () => {
  const f = await fixture()
  try {
    await f.state.saveSession('session', snapshot(1))
    const path = join(f.pathOf('session'), ChatSessionStateFileName)
    const original = await readFile(path, 'utf8')
    for (const workers of [
      [{ messages: [] }],
      [{ threadId: ' ', messages: [] }],
      [{ threadId: 'worker' }],
      [{ threadId: 'worker', messages: null }],
      [
        { threadId: 'worker', messages: [] },
        { threadId: 'worker', messages: [] },
      ],
    ]) {
      const input = snapshot(1)
      Reflect.set(input, 'workerThreads', workers)
      await assert.rejects(f.state.saveSession('session', input), { code: 'VALIDATION' })
      assert.throws(() => f.state.saveSessionSync('session', input), { code: 'VALIDATION' })
      assert.equal(await readFile(path, 'utf8'), original)
    }
    assert.deepEqual(
      (await f.state.loadWorkerThreadDetail('session', 'worker')).workerThread?.messages,
      [workerMessage()]
    )
  } finally {
    await f.dispose()
  }
})

void test('a corrupt manifest worker index is not replaced with empty execution history', async () => {
  const f = await fixture()
  try {
    await f.state.saveSession('session', snapshot(1))
    const dir = f.pathOf('session')
    const path = join(dir, ChatSessionStateFileName)
    const original = await readFile(path, 'utf8')
    const detailPath = await detailPathOf(dir)
    const detail = await readFile(detailPath, 'utf8')
    const bodies: string[] = ['{broken worker index']
    for (const patch of [
      { version: 1 },
      { sessionId: 'other' },
      { workerThreads: [{ threadId: 'worker' }] },
      {
        workerThreads: [
          { threadId: 'worker', messages: [] },
          { threadId: 'worker', messages: [] },
        ],
      },
    ])
      bodies.push(JSON.stringify({ ...JSON.parse(original), ...patch }))
    for (const body of bodies) {
      await writeFile(path, body)
      await assert.rejects(f.state.saveSession('session', snapshot(1)), {
        code: 'STORAGE_READ_FAILED',
      })
      assert.throws(() => f.state.saveSessionSync('session', snapshot(1)), {
        code: 'STORAGE_READ_FAILED',
      })
      assert.equal(await readFile(path, 'utf8'), body)
      assert.equal(await readFile(detailPath, 'utf8'), detail)
      await writeFile(path, original)
    }
  } finally {
    await f.dispose()
  }
})

void test('missing or mismatched worker details block summary saves and explicit detail reads', async () => {
  const f = await fixture()
  try {
    await f.state.saveSession('session', snapshot(1))
    const dir = f.pathOf('session')
    const path = await detailPathOf(dir)
    const original = await readFile(path, 'utf8')
    const summaryPath = join(dir, ChatSessionStateFileName)
    const summary = await readFile(summaryPath, 'utf8')
    const input = snapshot(1)
    input.workerThreads = [{ threadId: 'worker', title: 'new metadata', messages: [] }]
    const bodies: Array<Nullable<string>> = [null, '{broken detail']
    for (const patch of [
      { version: 1 },
      { sessionId: 'other' },
      { threadId: 'other' },
      { messages: null },
      { messages: [{ ...workerMessage(), timestamp: null }] },
    ])
      bodies.push(JSON.stringify({ ...JSON.parse(original), ...patch }))
    for (const body of bodies) {
      if (body === null) await rm(path)
      else await writeFile(path, body)
      await assert.rejects(f.state.loadWorkerThreadDetail('session', 'worker'), {
        code: 'STORAGE_READ_FAILED',
      })
      await assert.rejects(f.state.saveSession('session', input), { code: 'STORAGE_READ_FAILED' })
      assert.throws(() => f.state.saveSessionSync('session', input), {
        code: 'STORAGE_READ_FAILED',
      })
      assert.equal(await readFile(summaryPath, 'utf8'), summary)
      if (body === null) await assert.rejects(stat(path), { code: 'ENOENT' })
      else assert.equal(await readFile(path, 'utf8'), body)
      await writeFile(path, original)
    }
    // 未被索引引用的详情不参与恢复，也不能伪装成当前线程。
    await writeFile(
      getWorkerThreadDetailPath(dir, 'f'.repeat(64)),
      JSON.stringify({
        ...JSON.parse(original),
        threadId: 'orphan',
        messages: [],
      })
    )
    assert.deepEqual(await f.state.loadWorkerThreadDetail('session', 'orphan'), {
      workerThread: null,
      payloads: {},
    })
    await f.state.saveSession('session', input)
    assert.deepEqual(
      (await f.state.loadWorkerThreadDetail('session', 'worker')).workerThread?.messages,
      [workerMessage()]
    )
  } finally {
    await f.dispose()
  }
})

void test('v2 requires its full snapshot and does not read or accept a previous shape', async () => {
  const f = await fixture()
  try {
    await f.state.saveSession('session', snapshot(3))
    const path = join(f.pathOf('session'), ChatSessionStateFileName)
    const prior = await readFile(path, 'utf8')
    for (const field of ['timeline', 'workerThreads', 'payloads']) {
      const input = snapshot(1)
      Reflect.deleteProperty(input, field)
      await assert.rejects(f.state.saveSession('session', input), { code: 'VALIDATION' })
      assert.throws(() => f.state.saveSessionSync('session', input), { code: 'VALIDATION' })
    }
    const previous = snapshot(1)
    Reflect.set(previous, 'version', 1)
    await assert.rejects(f.state.saveSession('session', previous), { code: 'VALIDATION' })
    assert.equal(await readFile(path, 'utf8'), prior)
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
    next.timeline = {
      key: branchTimelineKey('main'),
      messages: tail,
      messagePaging: { loadedFromIndex: 160, totalCount: 180 },
    }
    await f.state.saveSession('session', next)
    assert.deepEqual(await allMessages(f.state, 'session'), [
      ...initial.timeline.messages.slice(0, 160),
      ...tail,
    ])
    // 时间线没有缩短的路径：一份空快照不能覆盖掉已经存下的消息。
    assert.deepEqual(f.state.saveSessionSync('session', snapshot(0)), {
      status: 'not-committed',
      reason: 'not-applied',
    })
    assert.equal((await allMessages(f.state, 'session')).length, 180)
  } finally {
    await f.dispose()
  }
})

void test('invalid paging and malformed timelines reject both saves without changing the archive', async () => {
  const f = await fixture()
  try {
    const initial = snapshot(180)
    await f.state.saveSession('session', initial)
    const path = join(f.pathOf('session'), ChatSessionStateFileName)
    const original = await readFile(path, 'utf8')
    const invalidPaging: unknown[] = [
      {},
      { loadedFromIndex: -1, totalCount: 180 },
      { loadedFromIndex: 160.5, totalCount: 180 },
      { loadedFromIndex: 160, totalCount: 180.5 },
      { loadedFromIndex: 181, totalCount: 180 },
      { loadedFromIndex: Number.NaN, totalCount: 180 },
      { loadedFromIndex: 160, totalCount: Infinity },
      { loadedFromIndex: '160', totalCount: 180 },
    ]
    const inputs = invalidPaging.map((paging) => {
      const input = snapshot(1)
      Reflect.set(input.timeline, 'messagePaging', paging)
      return input
    })
    const invalidMessage = snapshot(2)
    Reflect.deleteProperty(invalidMessage.timeline.messages[0]!, 'blocks')
    const duplicateTimeline = snapshot(1)
    Reflect.set(duplicateTimeline, 'timeline', [duplicateTimeline.timeline])
    const wrongTimeline = snapshot(1)
    wrongTimeline.timeline.key = branchTimelineKey('unrelated')
    const missingTimeline = snapshot(1)
    Reflect.deleteProperty(missingTimeline, 'timeline')
    for (const input of [
      ...inputs,
      invalidMessage,
      duplicateTimeline,
      wrongTimeline,
      missingTimeline,
    ]) {
      await assert.rejects(f.state.saveSession('session', input), { code: 'VALIDATION' })
      assert.throws(() => f.state.saveSessionSync('session', input), { code: 'VALIDATION' })
      assert.equal(await readFile(path, 'utf8'), original)
    }
    assert.deepEqual(await allMessages(f.state, 'session'), initial.timeline.messages)
  } finally {
    await f.dispose()
  }
})

void test('a declared window starting at zero preserves the saved suffix and stale counts cannot truncate', async () => {
  const f = await fixture()
  try {
    const initial = snapshot(180)
    await f.state.saveSession('session', initial)
    const input = snapshot(2)
    input.timeline.messagePaging = { loadedFromIndex: 0, totalCount: 0 }
    input.timeline.messages[0]!.blocks = [{ type: 'text', text: 'revised' }]
    await f.state.saveSession('session', input)
    assert.deepEqual(await allMessages(f.state, 'session'), [
      ...input.timeline.messages,
      ...initial.timeline.messages.slice(2),
    ])
    input.timeline.messages[0]!.blocks = [{ type: 'text', text: 'sync revision' }]
    f.state.saveSessionSync('session', input)
    assert.deepEqual(await allMessages(f.state, 'session'), [
      ...input.timeline.messages,
      ...initial.timeline.messages.slice(2),
    ])
    // 新会话的零起点窗口可以实体化；正起点的尾窗不能凭空补齐缺失前缀。
    await f.state.saveSession('fresh', input)
    assert.deepEqual(await allMessages(f.state, 'fresh'), input.timeline.messages)
    input.timeline.messagePaging = { loadedFromIndex: 181, totalCount: 182 }
    for (const sessionId of ['session', 'missing']) {
      await assert.rejects(f.state.saveSession(sessionId, input), { code: 'VALIDATION' })
      assert.throws(() => f.state.saveSessionSync(sessionId, input), { code: 'VALIDATION' })
    }
    assert.equal((await allMessages(f.state, 'session')).length, 180)
    await assert.rejects(stat(join(f.members, 'missing')), { code: 'ENOENT' })
  } finally {
    await f.dispose()
  }
})

void test('missing, corrupt or mismatched chunks stop partial saves before any archive write', async () => {
  const f = await fixture()
  try {
    await f.state.saveSession('session', snapshot(180))
    const manifestPath = join(f.pathOf('session'), ChatSessionStateFileName)
    const originalManifest = await readFile(manifestPath, 'utf8')
    const chunkPath = getChunkPath(
      f.pathOf('session'),
      branchTimelineKey('main'),
      JSON.parse(originalManifest).timeline.chunks[0].hash
    )
    const originalChunk = await readFile(chunkPath, 'utf8')
    const input = snapshot(1)
    input.timeline.messagePaging = { loadedFromIndex: 179, totalCount: 180 }
    const corruptBodies: Array<Nullable<string>> = [null, '{broken chunk']
    for (const patch of [
      { version: 1 },
      { sessionId: 'other' },
      { timelineKey: branchTimelineKey('other') },
      { start: 1 },
      { end: 63 },
      { messages: [] },
      { messages: [{ ...message(0), blocks: null }] },
      // 外框仍有效，内容哈希揭示正文已经不属于当前索引。
      {
        messages: Array.from({ length: 64 }, (_, index) => ({ ...message(index), revised: true })),
      },
    ])
      corruptBodies.push(JSON.stringify({ ...JSON.parse(originalChunk), ...patch }))
    for (const body of corruptBodies) {
      if (body === null) await rm(chunkPath)
      else await writeFile(chunkPath, body)
      await assert.rejects(allMessages(f.state, 'session'), { code: 'STORAGE_READ_FAILED' })
      await assert.rejects(f.state.saveSession('session', input), { code: 'STORAGE_READ_FAILED' })
      assert.throws(() => f.state.saveSessionSync('session', input), {
        code: 'STORAGE_READ_FAILED',
      })
      assert.equal(await readFile(manifestPath, 'utf8'), originalManifest)
      if (body === null) await assert.rejects(stat(chunkPath), { code: 'ENOENT' })
      else assert.equal(await readFile(chunkPath, 'utf8'), body)
      await writeFile(chunkPath, originalChunk)
    }
    // 受损分片落在首屏窗口里时，展示入口也不能交付错位的残缺消息。
    const latestChunk = getChunkPath(
      f.pathOf('session'),
      branchTimelineKey('main'),
      JSON.parse(originalManifest).timeline.chunks[2].hash
    )
    await writeFile(latestChunk, '{broken chunk')
    await assert.rejects(f.state.loadSession('session'), { code: 'STORAGE_READ_FAILED' })
    assert.equal((await f.state.loadStartupSessionState('session')).activeEntry, null)
    const [damaged] = await f.state.loadAllSessions()
    assert.equal(damaged?.corrupted, true)
    const restored = JSON.parse(damaged!.data).messages
    assert.ok(restored.length > 0)
    const broken = JSON.parse(originalManifest).timeline.chunks[2]
    assert.ok(
      restored.every(
        (message: { timestamp: number }) =>
          message.timestamp < broken.start || message.timestamp >= broken.end
      )
    )
    await assert.rejects(f.state.saveSession('session', snapshot(1)))
    assert.throws(() => f.state.saveSessionSync('session', snapshot(1)))
    assert.equal(await readFile(latestChunk, 'utf8'), '{broken chunk')
  } finally {
    await f.dispose()
  }
})

void test('mixed history restores healthy sessions, retains damaged entries and permits removing an unreadable archive without rewriting originals', async () => {
  const f = await fixture()
  try {
    for (const id of ['healthy', 'damaged', 'hidden']) await f.state.saveSession(id, snapshot(1))
    const damagedPath = join(f.pathOf('damaged'), ChatSessionStateFileName)
    const damaged = JSON.parse(await readFile(damagedPath, 'utf8'))
    damaged.version = 999
    const damagedBytes = JSON.stringify(damaged)
    await writeFile(damagedPath, damagedBytes)
    const hiddenPath = join(f.pathOf('hidden'), ChatSessionStateFileName)
    await writeFile(hiddenPath, '{unreadable')
    const entries = await f.state.loadAllSessions()
    const unknown = entries.find((entry) => entry.sessionId.startsWith('damaged-archive-'))!
    assert.equal(unknown.corrupted, true)
    assert.deepEqual(
      entries
        .filter((entry) => entry !== unknown)
        .map((entry) => entry.sessionId)
        .sort(),
      ['damaged', 'healthy']
    )
    assert.equal(entries.find((entry) => entry.sessionId === 'damaged')?.corrupted, true)
    assert.equal(entries.find((entry) => entry.sessionId === 'healthy')?.corrupted, undefined)
    assert.equal((await f.state.loadStartupSessionState('damaged')).activeEntry, null)
    assert.equal(
      (await f.state.loadStartupSessionState('healthy')).activeEntry?.sessionId,
      'healthy'
    )
    assert.equal(await readFile(damagedPath, 'utf8'), damagedBytes)
    assert.equal(await readFile(hiddenPath, 'utf8'), '{unreadable')
    await f.state.deleteSession(unknown.sessionId)
    await assert.rejects(readFile(hiddenPath), { code: 'ENOENT' })
    await f.state.saveSession('healthy', snapshot(2))
    assert.equal((await allMessages(f.state, 'healthy')).length, 2)
    await assert.rejects(f.state.saveSession('damaged', snapshot(1)))
    assert.equal(await readFile(damagedPath, 'utf8'), damagedBytes)
  } finally {
    await f.dispose()
  }
})

void test('structurally corrupt manifests reject saving instead of dropping invalid references', async () => {
  const f = await fixture()
  try {
    await f.state.saveSession('session', snapshot(180))
    const path = join(f.pathOf('session'), ChatSessionStateFileName)
    const original = await readFile(path, 'utf8')
    for (const corrupt of [
      (manifest: SessionManifest) => {
        manifest.timeline.chunks.splice(1, 1)
      },
      (manifest: SessionManifest) => {
        manifest.timeline.chunks[0]!.start = 1
      },
      (manifest: SessionManifest) => {
        manifest.timeline.chunks[0]!.end = 63
      },
      (manifest: SessionManifest) => {
        manifest.timeline.chunks[0]!.hash = '../outside'
      },
      (manifest: SessionManifest) => {
        manifest.timeline.messageCount = 179
      },
      (manifest: SessionManifest) => {
        manifest.timeline.key = branchTimelineKey('missing')
      },
      (manifest: SessionManifest) => {
        manifest.workerThreads.push(manifest.workerThreads[0]!)
      },
    ]) {
      const manifest = JSON.parse(original)
      corrupt(manifest)
      const raw = JSON.stringify(manifest)
      await writeFile(path, raw)
      await assert.rejects(f.state.saveSession('session', snapshot(1)), {
        code: 'STORAGE_READ_FAILED',
      })
      assert.throws(() => f.state.saveSessionSync('session', snapshot(1)), {
        code: 'STORAGE_READ_FAILED',
      })
      assert.equal(await readFile(path, 'utf8'), raw)
    }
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
    input.timeline.messages[0].blocks.length = 0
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
    assert.deepEqual(await allMessages(f.state, 'session'), [])
    assert.deepEqual(await f.state.loadWorkerThreadDetail('session', 'worker'), {
      workerThread: null,
      payloads: {},
    })
    assert.deepEqual((await f.state.loadOlderMessages('session', 5, 5)).messages, [])
    await assert.rejects(stat(join(f.members, 'session')), { code: 'ENOENT' })
  } finally {
    await f.dispose()
  }
})

void test('missing group data is empty, unreadable data rejects, and corrupt bytes are quarantined', async () => {
  const f = await fixture()
  try {
    assert.equal(await f.folders.load(), null)
    await mkdir(f.folderPath)
    await assert.rejects(f.folders.load(), { code: 'EISDIR' })
    await rm(f.folderPath, { recursive: true })
    await writeFile(f.folderPath, '{broken groups')
    assert.equal(await f.folders.load(), null)
    const quarantined = (await readdir(f.root)).find((name) =>
      name.startsWith('folders.json.corrupt-')
    )!
    assert.equal(await readFile(join(f.root, quarantined), 'utf8'), '{broken groups')
  } finally {
    await f.dispose()
  }
})

void test('search reads the complete timeline and observes async, sync, folder and delete commits immediately', async () => {
  const f = await fixture()
  const search = new SessionSearchService({ state: f.state, folders: f.folders })
  try {
    const input = snapshot(180)
    input.timeline.messages[0].blocks = [{ type: 'text', text: 'early_unique_token' }]
    input.timeline.messages[179].blocks = [{ type: 'text', text: 'last_unique_token' }]
    await f.state.saveSession('session', input)
    const folders = folderSnapshot()
    await f.folders.save(folders)
    const early = await search.searchSessions({ query: 'early_unique_token' })
    assert.equal(early.groups[0].matches[0].messageIndex, 0)
    assert.equal(
      (await search.searchSessions({ query: 'last_unique_token' })).groups[0].matches[0]
        .messageIndex,
      179
    )
    folders.folders[0].title = 'canonical title'
    await f.folders.save(folders)
    assert.equal((await search.searchSessions({ query: 'canonical title' })).groups.length, 0)
    folders.folders[0].title = 'renamed title'
    f.folders.saveSync(folders)
    assert.equal((await search.searchSessions({ query: 'canonical title' })).groups.length, 0)
    assert.equal((await search.searchSessions({ query: 'original' })).groups[0].title, 'original')
    input.timeline.messages[0].blocks = [{ type: 'text', text: 'revised_unique_token' }]
    await f.state.saveSession('session', input)
    assert.equal((await search.searchSessions({ query: 'early_unique_token' })).groups.length, 0)
    assert.equal((await search.searchSessions({ query: 'revised_unique_token' })).groups.length, 1)
    input.timeline.messages[0].blocks = [{ type: 'text', text: 'synced_unique_token' }]
    f.state.saveSessionSync('session', input)
    assert.equal((await search.searchSessions({ query: 'revised_unique_token' })).groups.length, 0)
    assert.equal((await search.searchSessions({ query: 'synced_unique_token' })).groups.length, 1)
    await f.state.deleteSession('session')
    assert.deepEqual((await search.searchSessions({ query: 'synced_unique_token' })).groups, [])
  } finally {
    await f.dispose()
  }
})

void test('search discovers manifests but does not load individually archived timeline bytes', async () => {
  const f = await fixture()
  const search = new SessionSearchService({ state: f.state, folders: f.folders })
  try {
    const input = snapshot(1)
    input.timeline.messages[0].blocks = [{ type: 'text', text: 'visible needle' }]
    await f.state.saveSession('session', input)
    const folders = folderSnapshot()
    folders.folders[0].memberSessionIds.push('archived-member', 'missing-member')
    folders.folders.push({
      ...folders.folders[0],
      id: 'archived-folder',
      archivedAt: 0,
      memberSessionIds: ['archived-folder-member'],
    })
    await f.folders.save(folders)
    const excluded = ['archived-member', 'archived-folder-member', 'orphan']
    for (const id of excluded) {
      const hidden = snapshot(1)
      hidden.session.folderId = id === 'orphan' ? 'unregistered-folder' : 'folder'
      hidden.session.archivedAt = 0
      await f.state.saveSession(id, hidden)
      const path = join(f.pathOf(id), ChatSessionStateFileName)
      const manifest = JSON.parse(await readFile(path, 'utf8'))
      manifest.timeline.chunks[0].hash = '0'.repeat(64)
      await writeFile(path, JSON.stringify(manifest))
    }
    const found = await search.searchSessions({ query: 'needle', limit: 1 })
    assert.equal(found.groups[0].sessionId, 'session')
    assert.equal(found.groups[0].folderId, 'folder')

    const manifestPath = join(f.pathOf('session'), ChatSessionStateFileName)
    const original = await readFile(manifestPath)
    await writeFile(manifestPath, '{broken visible manifest')
    assert.deepEqual(
      (
        await new SessionSearchService({ state: f.state, folders: f.folders }).searchSessions({
          query: 'needle',
        })
      ).groups,
      []
    )
    assert.equal(await readFile(manifestPath, 'utf8'), '{broken visible manifest')
    const wrongIdentity = JSON.parse(original.toString('utf8')) as SessionManifest
    wrongIdentity.sessionId = 'orphan'
    const wrongBytes = JSON.stringify(wrongIdentity)
    await writeFile(manifestPath, wrongBytes)
    assert.deepEqual(
      (
        await new SessionSearchService({ state: f.state, folders: f.folders }).searchSessions({
          query: 'needle',
        })
      ).groups,
      []
    )
    assert.equal(await readFile(manifestPath, 'utf8'), wrongBytes)
    await rm(manifestPath)
    await mkdir(manifestPath)
    assert.deepEqual(
      (
        await new SessionSearchService({ state: f.state, folders: f.folders }).searchSessions({
          query: 'needle',
        })
      ).groups,
      []
    )
    assert.equal((await stat(manifestPath)).isDirectory(), true)
    await rm(manifestPath, { recursive: true })
    await writeFile(manifestPath, original)
    assert.equal(
      (
        await new SessionSearchService({ state: f.state, folders: f.folders }).searchSessions({
          query: 'needle',
        })
      ).groups[0].sessionId,
      'session'
    )

    const restoredPath = join(f.pathOf('archived-member'), ChatSessionStateFileName)
    const restored = JSON.parse(await readFile(restoredPath, 'utf8'))
    restored.session.archivedAt = null
    await writeFile(restoredPath, JSON.stringify(restored))
    assert.equal(
      (
        await new SessionSearchService({ state: f.state, folders: f.folders }).searchSessions({
          query: 'needle',
        })
      ).groups[0].sessionId,
      'session'
    )
  } finally {
    await f.dispose()
  }
})

void test('startup reads actual session archive state before loading its timeline', async () => {
  const f = await fixture()
  try {
    const input = snapshot(1)
    input.session.archivedAt = 0
    await f.state.saveSession('archived', input)
    const path = join(f.pathOf('archived'), ChatSessionStateFileName)
    const manifest = JSON.parse(await readFile(path, 'utf8'))
    manifest.timeline.chunks[0].hash = '0'.repeat(64)
    await writeFile(path, JSON.stringify(manifest))
    assert.equal((await f.state.loadStartupSessionState('archived')).activeEntry, null)
    await assert.rejects(f.state.loadSession('archived'))
  } finally {
    await f.dispose()
  }
})

void test('history service commits real snapshots before acknowledging and deletes all owned files', async () => {
  const f = await fixture()
  const input = snapshot(180)
  input.session.streamRecoveryCheckpoint = { version: 1, sequence: 12 }
  let acknowledged = 0
  let saved = 0
  const service = new HistoryService({
    state: f.state,
    folders: f.folders,
    recovery: {
      acknowledge: async (id, sequence) => {
        acknowledged += 1
        assert.equal(sequence, 12)
        const entries = await f.state.loadAllSessions()
        assert.equal(entries[0].sessionId, id)
        assert.equal(JSON.parse(entries[0].data).title, 'original')
      },
      closeSession: async () => {},
      flush: async () => {},
    },
    stopSession: async () => {},
    observers: [
      {
        name: 'test',
        saved: () => {
          saved += 1
        },
      },
    ],
  })
  try {
    const saving = service.saveSession({ sessionId: 'session', snapshot: input })
    input.session.title = 'mutated after admission'
    input.session.streamRecoveryCheckpoint = { version: 1, sequence: 999 }
    await saving
    assert.equal(acknowledged, 1)
    assert.equal(saved, 1)
    for (const paging of [
      { loadedFromIndex: -1, totalCount: 180 },
      { loadedFromIndex: 181, totalCount: 182 },
    ]) {
      const invalid = snapshot(1)
      invalid.timeline.messagePaging = paging
      invalid.session.streamRecoveryCheckpoint = { version: 1, sequence: 999 }
      await assert.rejects(service.saveSession({ sessionId: 'session', snapshot: invalid }), {
        code: 'VALIDATION',
      })
      assert.throws(() => service.saveSessionSync({ sessionId: 'session', snapshot: invalid }), {
        code: 'VALIDATION',
      })
    }
    assert.equal(acknowledged, 1)
    assert.equal(saved, 1)
    await service.deleteSession('session')
    await assert.rejects(stat(f.pathOf('session')), { code: 'ENOENT' })
    assert.deepEqual(await f.state.loadAllSessions(), [])
  } finally {
    await service.close()
    await f.dispose()
  }
})

void test('删除成员只清空匹配的会话绑定，保留归档、消息、工作线程及其他成员，迟到写入不恢复绑定', async () => {
  const f = await fixture()
  try {
    const removed = '86a58597-9957-4fe9-aace-f5f82dbef333'
    const kept = 'bfe71320-8773-43a2-8eae-a354c8b53c4b'
    const input = snapshot(180)
    const linked = { ...input, session: { ...input.session, personId: removed, updatedAt: 3 } }
    await f.state.saveSession('open', linked)
    await f.state.saveSession('archived', {
      ...linked,
      session: { ...linked.session, archivedAt: 5, folderId: 'folder' },
    })
    await f.state.saveSession('other', { ...input, session: { ...input.session, personId: kept } })
    const before = await Promise.all(
      ['open', 'archived', 'other'].map((id) => manifestOf(f.pathOf(id)))
    )
    await mkdir(f.pathOf('empty'), { recursive: true })
    await mkdir(f.pathOf('damaged'), { recursive: true })
    const damaged = join(f.pathOf('damaged'), ChatSessionStateFileName)
    await writeFile(damaged, '{broken')
    await f.state.unbindPerson(removed)
    assert.equal(await readFile(damaged, 'utf8'), '{broken')
    assert.deepEqual(await readdir(f.pathOf('empty')), [])
    const reopened = new ChatStateStore({ paths: f.paths, isTurnInput: () => false })
    for (const manifest of before) {
      const expected = manifest.sessionId === 'other' ? kept : null
      const dir = f.pathOf(manifest.sessionId)
      assert.deepEqual(await manifestOf(dir), {
        ...manifest,
        session: { ...manifest.session, personId: expected },
      })
      assert.deepEqual(await allMessages(reopened, manifest.sessionId), input.timeline.messages)
      assert.equal(
        JSON.parse((await reopened.loadSession(manifest.sessionId))!.data).personId,
        expected
      )
    }
    await f.state.saveSession('open', linked)
    assert.equal((await manifestOf(f.pathOf('open'))).session.personId, null)
    f.state.saveSessionSync('open', linked)
    assert.equal((await manifestOf(f.pathOf('open'))).session.personId, null)
    await f.state.saveSession('open', { ...linked, session: { ...linked.session, personId: kept } })
    assert.equal((await manifestOf(f.pathOf('open'))).session.personId, kept)
    assert.equal(linked.session.personId, removed)
  } finally {
    await f.dispose()
  }
})

void test('卸载只移除草稿和排队消息的手选项，保留历史消息，迟到写入和重装不会恢复旧代次', async () => {
  const f = await fixture()
  try {
    const removed = { id: 'review', generation: 'old' }
    const other = { id: 'review-plus', generation: 'kept' }
    const keep = { value: '无关消息', features: [other] }
    const before = {
      draft: { input: '保留正文', files: [{ name: 'file.md' }], features: [removed, other] },
      queue: {
        drafts: [{ id: 'first', value: '定时发送', features: [removed] }, keep],
        blockedId: 'first',
      },
    }
    const after = {
      draft: { ...before.draft, features: [other] },
      queue: { ...before.queue, drafts: [{ ...before.queue.drafts[0], features: [] }, keep] },
    }
    const base = snapshot(120)
    const linked = { ...base, session: { ...base.session, personId: 'other', composer: before } }
    for (const id of ['active', 'archived'])
      await f.state.saveSession(id, {
        ...linked,
        session: { ...linked.session, archivedAt: id === 'archived' ? 10 : null },
      })
    await f.state.saveSession('unrelated', base)
    const original = await manifestOf(f.pathOf('archived'))
    const untouched = await manifestOf(f.pathOf('unrelated'))
    await f.state.applyFeatureChange({ kind: 'installed', id: removed.id, generation: 'upgrade' })
    assert.deepEqual(await manifestOf(f.pathOf('archived')), original)
    await f.state.applyFeatureChange({ kind: 'removed', id: removed.id })
    assert.deepEqual(await manifestOf(f.pathOf('archived')), {
      ...original,
      session: { ...original.session, composer: after },
    })
    assert.deepEqual(await manifestOf(f.pathOf('unrelated')), untouched)
    const reopened = new ChatStateStore({ paths: f.paths, isTurnInput: () => false })
    for (const id of ['active', 'archived']) {
      assert.deepEqual(JSON.parse((await reopened.loadSession(id))!.data).composer, after)
      assert.deepEqual(await allMessages(reopened, id), base.timeline.messages)
    }
    await f.state.saveSession('active', linked)
    assert.deepEqual((await manifestOf(f.pathOf('active'))).session.composer, after)
    const fresh = { id: removed.id, generation: 'reinstalled' }
    await f.state.applyFeatureChange({ kind: 'installed', ...fresh })
    f.state.saveSessionSync('active', {
      ...linked,
      session: { ...linked.session, composer: { ...before, draft: { features: [fresh] } } },
    })
    assert.deepEqual((await manifestOf(f.pathOf('active'))).session.composer, {
      draft: { features: [fresh] },
      queue: after.queue,
    })
    assert.deepEqual(before.draft.features, [removed, other])
  } finally {
    await f.dispose()
  }
})
