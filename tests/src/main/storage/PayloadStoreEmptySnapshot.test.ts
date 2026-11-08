// 用真实存储验证快照准备、提交与同步换代的原子边界。
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { ChatSessionStateSaveSnapshot } from '@velaros/ipc'
import { branchTimelineKey, DEFAULT_ACTIVE_BRANCH_ID } from '@velaros/ipc'

import { assembleChatStores } from '../../../../src/main/bootstrap/assembly/chatStores'
import { storagePathService } from '../../../../src/main/bootstrap/assembly/SharedResources'

const SessionId = 'session-payload-empty'

function useTemporaryDataRoot(dataRoot: string): () => void {
  const previous = Reflect.get(storagePathService, 'resolvedDataRootDir')
  Reflect.set(storagePathService, 'resolvedDataRootDir', dataRoot)
  return () => Reflect.set(storagePathService, 'resolvedDataRootDir', previous)
}

function sessionSnapshot(text: string): ChatSessionStateSaveSnapshot {
  return {
    version: 2,
    session: { id: SessionId, activeBranchId: DEFAULT_ACTIVE_BRANCH_ID },
    timeline: {
      key: branchTimelineKey(DEFAULT_ACTIVE_BRANCH_ID),
      messages: [
        { id: 'answer', role: 'assistant', timestamp: 1, blocks: [{ type: 'text', text }] },
      ],
      messagePaging: null,
    },
    workerThreads: [],
    payloads: {},
  }
}

void test('较早会话的chunk和manifest暂存不会覆盖同步新转录，回执准确报告未提交', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-transcript-save-'))
  const restoreDataRoot = useTemporaryDataRoot(dataRoot)
  const store = assembleChatStores().chatStateStore
  // 分片写入由 store 私有的 TimelineChunkFiles 负责；在它写完分片后卡住，模拟较早的异步保存还没提交。
  const chunks = Reflect.get(store, 'chunks') as object
  const originalWriteChunks = Reflect.get(chunks, 'prepare').bind(chunks)
  let resume!: () => void
  let entered!: () => void
  const gate = new Promise<void>((resolve) => {
    resume = resolve
  })
  const ready = new Promise<void>((resolve) => {
    entered = resolve
  })
  Reflect.set(chunks, 'prepare', async (...args: unknown[]) => {
    await originalWriteChunks(...args)
    entered()
    await gate
  })
  try {
    const old = store.saveSession(SessionId, sessionSnapshot('old'))
    await ready
    assert.deepEqual(store.saveSessionSync(SessionId, sessionSnapshot('new')), {
      status: 'committed',
    })
    resume()
    assert.deepEqual(await old, { status: 'not-committed', reason: 'not-applied' })
    assert.deepEqual(JSON.parse((await store.loadSession(SessionId))!.data).messages[0].blocks, [
      { type: 'text', text: 'new' },
    ])
    assert.deepEqual(await store.saveSession(SessionId, sessionSnapshot('new')), {
      status: 'committed',
    })
    const invalid = sessionSnapshot('bad')
    Reflect.set(invalid, 'version', 0)
    await assert.rejects(store.saveSession(SessionId, invalid), { code: 'VALIDATION' })
    assert.throws(() => store.saveSessionSync(SessionId, invalid), { code: 'VALIDATION' })
    assert.deepEqual(JSON.parse((await store.loadSession(SessionId))!.data).messages[0].blocks, [
      { type: 'text', text: 'new' },
    ])
  } finally {
    resume()
    restoreDataRoot()
    await rm(dataRoot, { recursive: true, force: true })
  }
})

void test('同步窗口校验失败不会撤销已经准入的合法异步保存', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-invalid-sync-save-'))
  const restoreDataRoot = useTemporaryDataRoot(dataRoot)
  const store = assembleChatStores().chatStateStore
  const chunks = Reflect.get(store, 'chunks') as object
  const originalWriteChunks = Reflect.get(chunks, 'prepare').bind(chunks)
  const ready = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  Reflect.set(chunks, 'prepare', async (...args: unknown[]) => {
    await originalWriteChunks(...args)
    ready.resolve()
    await gate.promise
  })
  const accepted = store.saveSession(SessionId, sessionSnapshot('accepted'))
  try {
    await ready.promise
    const invalid = sessionSnapshot('bad')
    invalid.timeline.messagePaging = { loadedFromIndex: -1, totalCount: 1 }
    assert.throws(() => store.saveSessionSync(SessionId, invalid), { code: 'VALIDATION' })
    gate.resolve()
    assert.deepEqual(await accepted, { status: 'committed' })
    assert.deepEqual(JSON.parse((await store.loadSession(SessionId))!.data).messages[0].blocks, [
      { type: 'text', text: 'accepted' },
    ])
  } finally {
    gate.resolve()
    await Promise.allSettled([accepted])
    restoreDataRoot()
    await rm(dataRoot, { recursive: true, force: true })
  }
})

void test('对象发布失败仍等待同批准备收敛，保留旧根并允许重试', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-payload-preparation-'))
  const restoreDataRoot = useTemporaryDataRoot(dataRoot)
  const store = assembleChatStores().chatStateStore
  const old = sessionSnapshot('old')
  await store.saveSession(SessionId, old)
  const dir = storagePathService.getSessionArchivePath(SessionId)
  const prior = await readFile(join(dir, 'manifest.json'), 'utf8')
  const blocked = join(dir, 'payloads')
  await writeFile(blocked, 'not a directory')
  const chunks = Reflect.get(store, 'chunks') as object
  const prepare = Reflect.get(chunks, 'prepare').bind(chunks)
  const ready = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  Reflect.set(chunks, 'prepare', async (...args: unknown[]) => {
    await prepare(...args)
    ready.resolve()
    await gate.promise
  })
  const next = sessionSnapshot('new')
  next.payloads = { answer: JSON.stringify({ product: 'opaque' }) }
  let settled = false
  const saving = store.saveSession(SessionId, next)
  const observed = saving.then(
    () => {
      settled = true
    },
    () => {
      settled = true
    }
  )
  try {
    await ready.promise
    assert.equal(settled, false)
    gate.resolve()
    await assert.rejects(saving, (error: unknown) => {
      assert.ok(error instanceof Error)
      if (process.platform === 'win32') {
        assert.equal(Reflect.get(error, 'code'), 'EEXIST')
        assert.equal(Reflect.get(error, 'syscall'), 'mkdir')
        assert.equal(Reflect.get(error, 'path'), blocked)
      } else assert.equal(Reflect.get(error, 'code'), 'ENOTDIR')
      return true
    })
    await observed
    assert.equal(await readFile(blocked, 'utf8'), 'not a directory')
    assert.equal(await readFile(join(dir, 'manifest.json'), 'utf8'), prior)
    assert.deepEqual(
      JSON.parse((await store.loadSession(SessionId))!.data).messages[0].blocks,
      old.timeline.messages[0]!.blocks
    )
    assert.equal(
      (await readdir(dir, { recursive: true })).some((name) => name.endsWith('.pending')),
      false
    )
    await rm(blocked)
    Reflect.set(chunks, 'prepare', prepare)
    await store.saveSession(SessionId, next)
    assert.equal((await store.loadSession(SessionId))!.payloads.answer, next.payloads.answer)
  } finally {
    gate.resolve()
    await Promise.allSettled([saving])
    restoreDataRoot()
    await rm(dataRoot, { recursive: true, force: true })
  }
})
