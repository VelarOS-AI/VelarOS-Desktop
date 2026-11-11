import assert from 'node:assert/strict'
import { test } from 'node:test'

import { IpcChannel } from '@velaros/ipc'
import type { ChatFolderRegistrySnapshot } from '@velaros/ipc/protocol'

import { createSearchSnippet } from '@shared/searchText'
import { validateIpcRequestArgs } from '@main/adapters/ipc/requestSchemas'
import { SessionSearchService } from '@main/application/services/SessionSearchService'
import { prepareHistoryQuery, rankHistoryText } from '@main/domain/rules/HistorySearch'
import type { HistorySearchSource } from '@main/domain/types/HistoryTypes'

function source(id: string, count = 1): HistorySearchSource {
  return {
    sessionId: id,
    session: { title: id, updatedAt: Number(id) || 0 },
    messages: Array.from({ length: count }, (_, index) => ({
      id: `${id}-${index}`,
      role: 'user',
      timestamp: index,
      blocks: [{ type: 'text', text: 'needle' }],
    })),
  }
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function registry(...ids: string[]): ChatFolderRegistrySnapshot {
  return {
    version: 3,
    activeSessionId: null,
    updatedAt: 0,
    folders: ids.map((id) => ({
      id: `folder-${id}`,
      title: id,
      isPinned: false,
      sidebarOrder: null,
      createdAt: 0,
      updatedAt: 0,
      memberSessionIds: [id],
    })),
  }
}

void test('concurrent queries share reads; returned results cannot mutate the cache', async () => {
  const gate = deferred()
  let reads = 0
  const search = new SessionSearchService({
    folders: { load: async () => registry('session'), getRevision: () => 0 },
    state: {
      getRevision: () => 0,
      async *iterateSearchSessions() {
        reads++
        await gate.promise
        yield source('session')
      },
    },
  })
  const first = search.searchSessions({ query: 'needle' })
  const second = search.searchSessions({ query: 'needle' })
  gate.resolve()
  const [left, right] = await Promise.all([first, second])
  assert.equal(reads, 1)
  left.groups[0].title = 'mutated'
  left.groups[0].matches[0].snippet = 'mutated'
  assert.equal(right.groups[0].title, 'session')
  assert.equal(
    (await search.searchSessions({ query: 'needle' })).groups[0].matches[0].snippet,
    'needle'
  )
})

void test('an old read completing after deletion cannot republish deleted results', async () => {
  const gate = deferred()
  const started = deferred()
  let revision = 0
  let reads = 0
  const search = new SessionSearchService({
    folders: { load: async () => registry('deleted'), getRevision: () => 0 },
    state: {
      getRevision: () => revision,
      async *iterateSearchSessions() {
        reads++
        if (revision === 0) {
          started.resolve()
          await gate.promise
          yield source('deleted')
        }
      },
    },
  })
  const pending = search.searchSessions({ query: 'needle' })
  await started.promise
  revision++
  assert.deepEqual((await search.searchSessions({ query: 'needle' })).groups, [])
  gate.resolve()
  assert.deepEqual((await pending).groups, [])
  assert.equal(reads, 2)
})

void test('failed reads are retried and expired cache observes external changes and backward clocks', async () => {
  let now = 100
  let reads = 0
  let current = 'first'
  let fail = true
  const search = new SessionSearchService({
    now: () => now,
    folders: { load: async () => registry('first', 'external', 'backward'), getRevision: () => 0 },
    state: {
      getRevision: () => 0,
      async *iterateSearchSessions() {
        reads++
        if (fail) throw new Error('read failed')
        yield source(current)
      },
    },
  })
  await assert.rejects(search.searchSessions({ query: 'needle' }), /read failed/)
  fail = false
  assert.equal((await search.searchSessions({ query: 'needle' })).groups[0].sessionId, 'first')
  current = 'external'
  now += 4999
  assert.equal((await search.searchSessions({ query: 'needle' })).groups[0].sessionId, 'first')
  now++
  assert.equal((await search.searchSessions({ query: 'needle' })).groups[0].sessionId, 'external')
  current = 'backward'
  now = 0
  assert.equal((await search.searchSessions({ query: 'needle' })).groups[0].sessionId, 'backward')
  assert.equal(reads, 4)
})

void test('result limits apply to blank and content queries without starving matching sessions', async () => {
  const search = new SessionSearchService({
    folders: {
      load: async () => registry(...Array.from({ length: 60 }, (_, i) => String(i))),
      getRevision: () => 0,
    },
    state: {
      getRevision: () => 0,
      async *iterateSearchSessions() {
        for (let i = 0; i < 60; i++) yield source(String(i), i === 0 ? 300 : 4)
      },
    },
  })
  assert.equal((await search.searchSessions({ query: '', limit: 0.5 })).groups.length, 1)
  assert.equal((await search.searchSessions({ query: '', limit: 2 })).groups[0].sessionId, '59')
  assert.equal((await search.searchSessions({ query: '', limit: Number.NaN })).groups.length, 20)
  const result = await search.searchSessions({ query: 'needle', limit: 1000 })
  assert.equal(result.groups.length, 50)
  assert.ok(result.groups.every((group) => group.matches.length === 3))
})

void test('tool names and parameters are searchable while opaque and partial blocks remain valid', async () => {
  const input = source('session')
  input.messages[0].blocks = [
    null,
    { type: 'text', text: 123 },
    { type: 'future-product-block', text: 'ignored' },
    { type: 'tool-call', toolName: 'files_read' },
    { type: 'tool-call', toolName: 'project_query', args: { path: 'src/important.ts' } },
  ]
  const original = structuredClone(input)
  const search = new SessionSearchService({
    folders: { load: async () => registry('session'), getRevision: () => 0 },
    state: {
      getRevision: () => 0,
      async *iterateSearchSessions() {
        yield input
      },
    },
  })
  assert.equal((await search.searchSessions({ query: 'files_read' })).groups.length, 1)
  assert.equal((await search.searchSessions({ query: 'src/important.ts' })).groups.length, 1)
  assert.equal((await search.searchSessions({ query: 'ignored' })).groups.length, 0)
  assert.deepEqual(input, original)
})

void test('search results retain the matching text after a case-expanding Unicode prefix', async () => {
  const input = source('unicode')
  input.messages[0].blocks = [
    { type: 'text', text: `${'İ'.repeat(240)} 😀 NEEDLE ${'suffix '.repeat(80)}` },
  ]
  const search = new SessionSearchService({
    folders: { load: async () => registry('unicode'), getRevision: () => 0 },
    state: {
      getRevision: () => 0,
      async *iterateSearchSessions() {
        yield input
      },
    },
  })
  const result = await search.searchSessions({ query: 'needle' })
  assert.equal(result.groups.length, 1)
  const snippet = result.groups[0].matches[0].snippet
  assert.ok(snippet.includes('😀 NEEDLE'))
  assert.ok(snippet.isWellFormed())
  assert.ok(snippet.length <= 180)
})

void test('product ranking preserves relevance, code and topic signals and snippets preserve Unicode', () => {
  assert.ok(Math.abs(rankHistoryText(prepareHistoryQuery('needle'), 'needle', 0, 1) - 0.96) < 1e-12)
  assert.equal(rankHistoryText(prepareHistoryQuery('无关'), 'ordinary text', 8, 10), 0)
  assert.ok(rankHistoryText(prepareHistoryQuery('src/task.ts'), 'task.ts', 0, 1) > 0)
  assert.ok(rankHistoryText(prepareHistoryQuery('timeout error'), 'exception', 0, 1) > 0)
  assert.ok(rankHistoryText(prepareHistoryQuery('计划'), '下一步', 0, 1) > 0)
  for (let budget = 1; budget < 20; budget++) {
    const snippet = createSearchSnippet('😀😀😀 needle 😀😀😀', ['needle'], budget)
    assert.ok(snippet.isWellFormed())
    assert.ok(snippet.length <= budget)
  }
})

void test('session archive state defines eligibility while folders only provide organization', async () => {
  const folders = registry('visible', 'archived-folder')
  folders.folders[0].memberSessionIds.push('B', 'archived-member')
  const archived = new Set(['archived-member', 'archived-folder'])
  folders.folders[1].archivedAt = 0
  let revision = 0
  let reads = 0
  const search = new SessionSearchService({
    folders: { load: async () => folders, getRevision: () => revision },
    state: {
      getRevision: () => 0,
      async *iterateSearchSessions(include) {
        reads++
        for (const id of ['visible', 'B', 'archived-member', 'archived-folder']) {
          const item = source(id)
          item.session.folderId = 'untrusted-source-folder'
          item.session.archivedAt = archived.has(id) ? 0 : null
          if (include(item.sessionId, item.session)) yield item
        }
        for (const item of [
          source('orphan'),
          {
            ...source('standalone'),
            session: { title: 'standalone', folderId: null, archivedAt: null },
          },
          { ...source('archived-root'), session: { folderId: null, archivedAt: 10 } },
        ])
          if (include(item.sessionId, item.session)) yield item
      },
    },
  })
  const result = await search.searchSessions({ query: 'needle', limit: 1 })
  assert.equal(reads, 1)
  assert.equal(result.groups.length, 1)
  assert.equal(result.groups[0].folderId, 'folder-visible')
  assert.deepEqual(
    (await search.searchSessions({ query: 'needle' })).groups
      .map((group) => group.sessionId)
      .sort(),
    ['B', 'orphan', 'standalone', 'visible']
  )
  archived.clear()
  folders.folders[1].archivedAt = null
  revision++
  assert.equal((await search.searchSessions({ query: 'needle' })).groups.length, 6)
  assert.equal(reads, 2)
  folders.folders[0].archivedAt = 0
  revision++
  assert.deepEqual(
    (await search.searchSessions({ query: 'needle' })).groups
      .map((group) => group.sessionId)
      .sort(),
    ['B', 'archived-folder', 'archived-member', 'orphan', 'standalone', 'visible']
  )
  assert.equal(reads, 3)
})

void test('history IPC validates search and read payloads before reaching stores', () => {
  for (const value of [undefined, {}, { query: 123 }, { query: 'ok', limit: Infinity }])
    assert.throws(
      () => validateIpcRequestArgs(IpcChannel.Chat_SearchSessions, [value] as never),
      /Invalid IPC request payload/
    )
  assert.doesNotThrow(() =>
    validateIpcRequestArgs(IpcChannel.Chat_SearchSessions, [{ query: '', limit: 0.5 }])
  )
  assert.throws(
    () =>
      validateIpcRequestArgs(IpcChannel.Chat_LoadOlderMessages, [
        { sessionId: 's', beforeIndex: -1, count: 60 },
      ]),
    /Invalid IPC request payload/
  )
  assert.doesNotThrow(() =>
    validateIpcRequestArgs(IpcChannel.Chat_LoadOlderMessages, [
      { sessionId: 's', beforeIndex: 180, count: 60 },
    ])
  )
  assert.throws(
    () =>
      validateIpcRequestArgs(IpcChannel.Chat_LoadWorkerThreadDetail, [
        { sessionId: 's', threadId: '' },
      ]),
    /Invalid IPC request payload/
  )
  assert.throws(
    () => validateIpcRequestArgs(IpcChannel.Chat_SaveSessionState, [{ sessionId: 's' }] as never),
    /Invalid IPC request payload/
  )
})
