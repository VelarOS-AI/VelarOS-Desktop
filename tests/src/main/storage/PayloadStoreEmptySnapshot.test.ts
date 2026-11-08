// 用真实存储验证快照准备、提交与同步换代的原子边界。
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { ChatSessionStateSaveSnapshot } from '@velaros/ipc'
import { branchTimelineKey, DEFAULT_ACTIVE_BRANCH_ID } from '@velaros/ipc'
import type { ChatSessionPayloadSnapshot } from '@velaros/ipc/protocol'

import { assembleChatStores } from '../../../../src/main/bootstrap/assembly/chatStores'
import { storagePathService } from '../../../../src/main/bootstrap/assembly/SharedResources'

const SessionId = 'session-payload-empty'

function useTemporaryDataRoot(dataRoot: string): () => void {
  const previous = Reflect.get(storagePathService, 'resolvedDataRootDir')
  Reflect.set(storagePathService, 'resolvedDataRootDir', dataRoot)
  return () => Reflect.set(storagePathService, 'resolvedDataRootDir', previous)
}

function emptySnapshot(): ChatSessionPayloadSnapshot {
  return { sessionId: SessionId, userMessages: {}, assistantMessages: {}, toolResults: {} }
}

void test('较早会话的chunk和manifest暂存不会覆盖同步新转录，回执准确报告未提交', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-transcript-save-'))
  const restoreDataRoot = useTemporaryDataRoot(dataRoot)
  const store = assembleChatStores().chatStateStore
  // 分片写入由 store 私有的 TimelineChunkFiles 负责；在它写完分片后卡住，模拟较早的异步保存还没提交。
  const chunks = Reflect.get(store, 'chunks') as object
  const originalWriteChunks = Reflect.get(chunks, 'writeChangedChunks').bind(chunks)
  let resume!: () => void
  let entered!: () => void
  const gate = new Promise<void>((resolve) => {
    resume = resolve
  })
  const ready = new Promise<void>((resolve) => {
    entered = resolve
  })
  const snapshot = (text: string): ChatSessionStateSaveSnapshot => ({
    version: 1,
    session: { id: SessionId, activeBranchId: DEFAULT_ACTIVE_BRANCH_ID },
    timelines: [
      {
        key: branchTimelineKey(DEFAULT_ACTIVE_BRANCH_ID),
        messages: [
          { id: 'answer', role: 'assistant', timestamp: 1, blocks: [{ type: 'text', text }] },
        ],
      },
    ],
  })
  Reflect.set(chunks, 'writeChangedChunks', async (...args: unknown[]) => {
    await originalWriteChunks(...args)
    entered()
    await gate
  })
  try {
    const old = store.saveSession(SessionId, snapshot('old'))
    await ready
    assert.deepEqual(store.saveSessionSync(SessionId, snapshot('new')), { status: 'committed' })
    resume()
    assert.deepEqual(await old, { status: 'not-committed', reason: 'not-applied' })
    assert.deepEqual((await store.loadSessionMessages(SessionId))[0]?.blocks, [
      { type: 'text', text: 'new' },
    ])
    assert.deepEqual(await store.saveSession(SessionId, snapshot('new')), { status: 'committed' })
    const invalid = snapshot('bad')
    Reflect.set(invalid, 'version', 0)
    await assert.rejects(store.saveSession(SessionId, invalid), { code: 'VALIDATION' })
    assert.throws(() => store.saveSessionSync(SessionId, invalid), { code: 'VALIDATION' })
    assert.deepEqual((await store.loadSessionMessages(SessionId))[0]?.blocks, [
      { type: 'text', text: 'new' },
    ])
  } finally {
    resume()
    restoreDataRoot()
    await rm(dataRoot, { recursive: true, force: true })
  }
})

void test('并行blob准备失败会等其余准备结束后清理，不发布正文或遗留暂存文件', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-payload-preparation-'))
  const restoreDataRoot = useTemporaryDataRoot(dataRoot)
  const store = assembleChatStores().chatPayloadStore
  const originalWrite = Reflect.get(store, 'writeJsonBlobIfChanged').bind(store)
  const preparations: Array<Promise<void>> = []
  Reflect.set(store, 'writeJsonBlobIfChanged', (...args: unknown[]) => {
    const pending: Promise<void> = originalWrite(...args)
    preparations.push(pending)
    return pending
  })
  const message = {
    messageId: 'good',
    role: 'assistant' as const,
    timestamp: 1,
    textBlocks: ['正文'],
    toolCalls: [],
  }
  const invalid = { ...message, messageId: 'invalid' }
  const circular: unknown[] = []
  circular.push(circular)
  Reflect.set(invalid, 'textBlocks', circular)
  try {
    await assert.rejects(
      store.saveSessionPayloads({
        ...emptySnapshot(),
        assistantMessages: { good: message, invalid },
      })
    )
    // 也等待被测调用启动的全部准备，使旧实现的提前返回/清理竞态确定地暴露。
    await Promise.allSettled(preparations)
    const files = await readdir(storagePathService.getSessionArchivePath(SessionId), {
      recursive: true,
    })
    assert.equal(
      files.some((file) => file.endsWith('.pending')),
      false
    )
    assert.deepEqual((await store.loadSessionPayloads(SessionId)).assistantMessages, {})
    await store.saveSessionPayloads({
      ...emptySnapshot(),
      assistantMessages: { good: message },
    })
    assert.deepEqual((await store.loadSessionPayloads(SessionId)).assistantMessages.good, message)
  } finally {
    restoreDataRoot()
    await rm(dataRoot, { recursive: true, force: true })
  }
})
