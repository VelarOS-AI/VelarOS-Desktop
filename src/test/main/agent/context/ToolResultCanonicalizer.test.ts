/**
 * @test-meta
 * title: Tool Result Canonicalizer
 * summary: 主进程 · Agent：验证相同工具结果会按内容寻址去重，并复用同一份 payload 引用。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  type CanonicalizeToolResultInput,
  type CanonicalToolResult,
  type ContextPayloadRecord,
  type ContextPayloadStore,
  InMemoryContextPayloadStore,
  ToolResultCanonicalizer,
} from '@velaros/agent-runtime'

class CountingContextPayloadStore implements ContextPayloadStore {
  public readonly inner = new InMemoryContextPayloadStore()
  public findByHashCalls = 0
  public findManyByHashCalls = 0
  public putCalls = 0
  public putManyCalls = 0

  public async findByHash(
    sessionId: string,
    hash: string
  ): Promise<ContextPayloadRecord | null> {
    this.findByHashCalls += 1
    return this.inner.findByHash(sessionId, hash)
  }

  public async findManyByHash(
    sessionId: string,
    hashes: readonly string[]
  ): Promise<Map<string, ContextPayloadRecord>> {
    this.findManyByHashCalls += 1
    const found = new Map<string, ContextPayloadRecord>()

    for (const hash of hashes) {
      const record = await this.inner.findByHash(sessionId, hash)
      if (record) found.set(hash, record)
    }

    return found
  }

  public async put(record: ContextPayloadRecord): Promise<ContextPayloadRecord> {
    this.putCalls += 1
    return this.inner.put(record)
  }

  public async putMany(
    records: readonly ContextPayloadRecord[]
  ): Promise<ContextPayloadRecord[]> {
    this.putManyCalls += 1
    const stored: ContextPayloadRecord[] = []

    for (const record of records) {
      stored.push(await this.inner.put(record))
    }

    return stored
  }

  public listForSession(sessionId: string): Promise<ContextPayloadRecord[]> {
    return this.inner.listForSession(sessionId)
  }
}

type BatchToolResultCanonicalizer = ToolResultCanonicalizer & {
  canonicalizeMany?: (
    inputs: readonly CanonicalizeToolResultInput[]
  ) => Promise<CanonicalToolResult[]>
}

test('ToolResultCanonicalizer references duplicate serialized payloads by hash', async () => {
  const store = new InMemoryContextPayloadStore()
  const canonicalizer = new ToolResultCanonicalizer(store)

  const first = await canonicalizer.canonicalize({
    sessionId: 's1',
    toolCallId: 'call_1',
    toolName: 'tool_find',
    serializedResult: '{"op":"find","pages":[]}',
  })
  const second = await canonicalizer.canonicalize({
    sessionId: 's1',
    toolCallId: 'call_2',
    toolName: 'tool_find',
    serializedResult: '{"op":"find","pages":[]}',
  })

  assert.equal(first.action, 'inline')
  assert.equal(second.action, 'dedupe-reference')
  assert.equal(second.visible.sameAsToolCallId, 'call_1')
  assert.equal((await store.listForSession('s1')).length, 1)
})

test('ToolResultCanonicalizer does not dedupe workspace root mutation results', async () => {
  const store = new InMemoryContextPayloadStore()
  const canonicalizer = new ToolResultCanonicalizer(store)

  const first = await canonicalizer.canonicalize({
    sessionId: 's1',
    toolCallId: 'call_1',
    toolName: 'workspace_add_root',
    serializedResult: '{"activeRoot":"/tmp/project","approved":true}',
  })
  const second = await canonicalizer.canonicalize({
    sessionId: 's1',
    toolCallId: 'call_2',
    toolName: 'workspace_add_root',
    serializedResult: '{"activeRoot":"/tmp/project","approved":true}',
  })

  assert.equal(first.action, 'inline')
  assert.equal(second.action, 'inline')
  assert.equal(second.visible.sameAsToolCallId, undefined)
  assert.equal((await store.listForSession('s1')).length, 2)
})

test('ToolResultCanonicalizer batches store access for multiple serialized payloads', async () => {
  const store = new CountingContextPayloadStore()
  const canonicalizer: BatchToolResultCanonicalizer = new ToolResultCanonicalizer(store)

  assert.equal(typeof canonicalizer.canonicalizeMany, 'function')

  const results = await canonicalizer.canonicalizeMany([
    {
      sessionId: 's1',
      toolCallId: 'call_1',
      toolName: 'tool_find',
      serializedResult: '{"op":"find","pages":["one"]}',
    },
    {
      sessionId: 's1',
      toolCallId: 'call_2',
      toolName: 'tool_read',
      serializedResult: '{"op":"read","pages":["two"]}',
    },
    {
      sessionId: 's1',
      toolCallId: 'call_3',
      toolName: 'tool_search',
      serializedResult: '{"op":"search","pages":["three"]}',
    },
  ])

  assert.equal(results.length, 3)
  assert.equal(new Set(results.map((result) => result.payloadRef)).size, 3)
  assert.equal(store.findManyByHashCalls, 1)
  assert.equal(store.findByHashCalls, 0)
  assert.equal(store.putManyCalls, 1)
  assert.equal(store.putCalls, 0)
  assert.equal((await store.listForSession('s1')).length, 3)
})
