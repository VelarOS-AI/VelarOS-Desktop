/**
 * @test-meta
 * title: Tool Payload Reference Planner
 * summary: 主进程 · Agent：验证 provider-bound 工具结果会预先落库并生成 payloadRef 映射。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  buildToolPayloadRefOccurrenceKey,
  buildToolPayloadRefsForProviderMessages,
  type ContextPayloadRecord,
  type ContextPayloadStore,
  InMemoryContextPayloadStore,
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

test('buildToolPayloadRefsForProviderMessages stores tool results and maps toolCallId to payloadRef', async () => {
  const store = new InMemoryContextPayloadStore()
  const messages: ModelMessage[] = [
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call_1',
          toolName: 'tool_find',
          output: { type: 'text', value: '{"op":"find","pages":["large"]}' },
        },
      ],
    },
  ]

  const refs = await buildToolPayloadRefsForProviderMessages({
    sessionId: 'session-1',
    messages,
    store,
  })

  assert.match(refs.call_1 ?? '', /^ctx-payload:session-1:/)
  assert.equal((await store.listForSession('session-1')).length, 1)
})

test('buildToolPayloadRefsForProviderMessages canonicalizes identical payload content once per pass', async () => {
  const store = new CountingContextPayloadStore()
  const sharedPayload = '{"op":"find","pages":["same"]}'
  const messages: ModelMessage[] = [
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call_1',
          toolName: 'tool_find',
          output: { type: 'text', value: sharedPayload },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call_2',
          toolName: 'tool_find',
          output: { type: 'text', value: sharedPayload },
        },
      ],
    },
  ]

  const refs = await buildToolPayloadRefsForProviderMessages({
    sessionId: 'session-1',
    messages,
    store,
  })

  assert.equal(refs.call_1, refs.call_2)
  assert.equal(store.findManyByHashCalls, 1)
  assert.equal(store.findByHashCalls, 0)
  assert.equal(store.putManyCalls, 1)
  assert.equal(store.putCalls, 0)
  assert.equal((await store.listForSession('session-1')).length, 1)
})

test('buildToolPayloadRefsForProviderMessages skips outputInline tools so they are never page-out referenced', async () => {
  const store = new InMemoryContextPayloadStore()
  const messages: ModelMessage[] = [
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call_map',
          toolName: 'tool_map',
          output: { type: 'text', value: '{"op":"map","pages":["large tool map"]}' },
        },
        {
          type: 'tool-result',
          toolCallId: 'call_find',
          toolName: 'tool_find',
          output: { type: 'text', value: '{"op":"find","pages":["large"]}' },
        },
      ],
    },
  ]

  const refs = await buildToolPayloadRefsForProviderMessages({
    sessionId: 'session-1',
    messages,
    store,
    isOutputInlineToolName: (toolName) => toolName === 'tool_map',
  })

  // tool_map 被豁免：既不入库也不产生 ref（下游 dedupe 因 !payloadRef 自然内联）。
  assert.equal(refs.call_map, undefined)
  assert.equal(refs[buildToolPayloadRefOccurrenceKey(0, 0)], undefined)
  // 非豁免工具照常落库并生成 ref。
  assert.match(refs.call_find ?? '', /^ctx-payload:session-1:/)
  assert.equal((await store.listForSession('session-1')).length, 1)
})

test('buildToolPayloadRefsForProviderMessages batches store access for multiple tool results', async () => {
  const store = new CountingContextPayloadStore()
  const messages: ModelMessage[] = [
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call_1',
          toolName: 'tool_find',
          output: { type: 'text', value: '{"op":"find","pages":["one"]}' },
        },
        {
          type: 'tool-result',
          toolCallId: 'call_2',
          toolName: 'tool_read',
          output: { type: 'text', value: '{"op":"read","pages":["two"]}' },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call_3',
          toolName: 'tool_search',
          output: { type: 'error-text', value: '{"op":"search","error":"large"}' },
        },
      ],
    },
  ]

  const refs = await buildToolPayloadRefsForProviderMessages({
    sessionId: 'session-1',
    messages,
    store,
  })

  assert.equal(Object.keys(refs).length, 6)
  assert.equal(new Set(Object.values(refs)).size, 3)
  assert.equal(refs[buildToolPayloadRefOccurrenceKey(0, 0)], refs.call_1)
  assert.equal(refs[buildToolPayloadRefOccurrenceKey(0, 1)], refs.call_2)
  assert.equal(refs[buildToolPayloadRefOccurrenceKey(1, 0)], refs.call_3)
  assert.equal(store.findManyByHashCalls, 1)
  assert.equal(store.findByHashCalls, 0)
  assert.equal(store.putManyCalls, 1)
  assert.equal(store.putCalls, 0)
  assert.equal((await store.listForSession('session-1')).length, 3)
})
