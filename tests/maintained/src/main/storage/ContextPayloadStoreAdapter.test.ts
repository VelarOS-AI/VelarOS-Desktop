import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { type ContextUserTextRecord, createContextUserTextRef } from '@velaros-ai/agent'
import type { ChatSessionPayloadSnapshot } from '@velaros-ai/agent/protocol'

import { ChatContextPayloadStoreAdapter } from '../../../../../src/main/storage/chat/ContextPayloadStoreAdapter'
import { ChatPayloadStore } from '../../../../../src/main/storage/chat/PayloadStore'
import { storagePathService } from '../../../../../src/main/storage/core/PathService'

const SessionId = 'context-user-text-storage'

function userTextRecord(index: number): ContextUserTextRecord {
  const text = `正文 ${index} ${'长文'.repeat(25_000)}`
  const hash = createHash('sha256').update(text).digest('hex')
  return {
    sessionId: SessionId,
    hash,
    payloadRef: createContextUserTextRef(SessionId, hash),
    messageKey: `user-${index}`,
    text,
    chars: text.length,
    createdAt: 1,
  }
}

function createStorage() {
  let snapshot: ChatSessionPayloadSnapshot = {
    sessionId: SessionId,
    userMessages: {},
    assistantMessages: {},
    toolResults: {},
  }
  const calls = { snapshot: 0, direct: 0, writes: 0 }
  const port: ConstructorParameters<typeof ChatContextPayloadStoreAdapter>[0] = {
    async loadSessionPayloads() {
      calls.snapshot += 1
      return snapshot
    },
    async loadToolPayload(_sessionId, key) {
      calls.direct += 1
      return snapshot.toolResults[key] ?? null
    },
    async mutateSessionPayloads(_sessionId, mutate) {
      const next = await mutate(snapshot)
      if (next) {
        calls.writes += 1
        snapshot = next
      }
    },
  }
  return {
    port,
    calls,
    get snapshot() {
      return snapshot
    },
    replace(next: ChatSessionPayloadSnapshot) {
      snapshot = next
    },
  }
}

void test('已存长文批量直读自身blob，不读取全会话或重复读取相同hash', async () => {
  const storage = createStorage()
  const adapter = new ChatContextPayloadStoreAdapter(storage.port)
  const records = Array.from({ length: 4 }, (_, index) => userTextRecord(index))
  await adapter.putUserTextMany(records)
  storage.calls.writes = 0
  const hashes = [...records.map((record) => record.hash), records[0]!.hash]

  for (let request = 0; request < 2; request += 1) {
    const found = await adapter.findUserTextsByHash(SessionId, hashes)
    assert.equal(found.size, 4)
    for (const record of records) {
      assert.equal(found.get(record.hash)?.text, record.text)
      assert.equal(found.get(record.hash)?.payloadRef, record.payloadRef)
    }
  }
  assert.deepEqual(storage.calls, { snapshot: 0, direct: 8, writes: 0 })
})

void test('只有user消息副本时，整批共享一次快照并保留全文引用', async () => {
  const storage = createStorage()
  const records = Array.from({ length: 4 }, (_, index) => userTextRecord(index))
  storage.replace({
    ...storage.snapshot,
    userMessages: Object.fromEntries(
      records.map((record) => [
        record.payloadRef,
        {
          role: 'user',
          textBlocks: [record.text],
          toolCalls: [],
        },
      ])
    ),
  })
  const adapter = new ChatContextPayloadStoreAdapter(storage.port)
  const found = await adapter.findUserTextsByHash(
    SessionId,
    records.map((record) => record.hash)
  )

  assert.equal(found.size, records.length)
  assert.deepEqual(storage.calls, { snapshot: 1, direct: 4, writes: 0 })
  for (const record of records) assert.equal(found.get(record.hash)?.text, record.text)
})

void test('外部清空后重新检查盘面，不复用已删除的payload引用', async () => {
  const storage = createStorage()
  const adapter = new ChatContextPayloadStoreAdapter(storage.port)
  const record = userTextRecord(0)
  await adapter.putUserText(record)
  assert.ok(await adapter.findUserTextByHash(SessionId, record.hash))
  storage.replace({
    sessionId: SessionId,
    userMessages: {},
    assistantMessages: {},
    toolResults: {},
  })
  assert.equal(await adapter.findUserTextByHash(SessionId, record.hash), null)

  await adapter.putUserText(record)
  assert.equal((await adapter.findUserTextByHash(SessionId, record.hash))?.text, record.text)
  assert.equal(storage.calls.writes, 2)
})

void test('批量存储用户长文保留现有消息和工具结果，重复写入不改盘面', async () => {
  const storage = createStorage()
  const unrelated = { serializedResult: '工具执行结果', displayResult: '工具执行结果' }
  const existingUser = { role: 'user' as const, textBlocks: ['原消息'], toolCalls: [] }
  storage.replace({
    ...storage.snapshot,
    userMessages: { original: existingUser },
    toolResults: { unrelated },
  })
  const adapter = new ChatContextPayloadStoreAdapter(storage.port)
  const record = userTextRecord(0)
  await adapter.putUserTextMany([record, record])
  await adapter.putUserTextMany([record])

  assert.deepEqual(storage.snapshot.toolResults.unrelated, unrelated)
  assert.deepEqual(storage.snapshot.userMessages.original, existingUser)
  assert.equal(storage.snapshot.toolResults[record.payloadRef]?.serializedResult, record.text)
  assert.deepEqual(storage.snapshot.userMessages[record.payloadRef]?.textBlocks, [record.text])
  assert.equal(storage.calls.writes, 1)
})

void test('实际blob存储恢复后可直接读回完整长文，显式清空后引用失效', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-context-payload-'))
  const previousRoot = Reflect.get(storagePathService, 'resolvedDataRootDir')
  Reflect.set(storagePathService, 'resolvedDataRootDir', dataRoot)
  try {
    const record = userTextRecord(0)
    await new ChatContextPayloadStoreAdapter(new ChatPayloadStore()).putUserText(record)
    const restored = new ChatPayloadStore()
    let snapshotReads = 0
    const adapter = new ChatContextPayloadStoreAdapter({
      loadToolPayload: (sessionId, key) => restored.loadToolPayload(sessionId, key),
      mutateSessionPayloads: (sessionId, mutate) =>
        restored.mutateSessionPayloads(sessionId, mutate),
      loadSessionPayloads: async (sessionId) => {
        snapshotReads += 1
        return restored.loadSessionPayloads(sessionId)
      },
    })
    assert.equal((await adapter.findUserTextByHash(SessionId, record.hash))?.text, record.text)
    assert.equal(snapshotReads, 0)
    await restored.saveSessionPayloads({
      sessionId: SessionId,
      userMessages: {},
      assistantMessages: {},
      toolResults: {},
    })
    assert.equal(await adapter.findUserTextByHash(SessionId, record.hash), null)
  } finally {
    Reflect.set(storagePathService, 'resolvedDataRootDir', previousRoot)
    await rm(dataRoot, { recursive: true, force: true })
  }
})
