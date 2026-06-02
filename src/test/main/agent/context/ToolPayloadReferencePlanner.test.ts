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
  InMemoryContextPayloadStore,
  buildToolPayloadRefsForProviderMessages,
  type ContextPayloadRecord,
  type ContextPayloadStore,
} from '@velaros/agent-runtime'

class CountingContextPayloadStore implements ContextPayloadStore {
  public readonly inner = new InMemoryContextPayloadStore()
  public findByHashCalls = 0
  public putCalls = 0

  public async findByHash(
    sessionId: string,
    hash: string
  ): Promise<ContextPayloadRecord | null> {
    this.findByHashCalls += 1
    return this.inner.findByHash(sessionId, hash)
  }

  public async put(record: ContextPayloadRecord): Promise<ContextPayloadRecord> {
    this.putCalls += 1
    return this.inner.put(record)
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
  assert.equal(store.findByHashCalls, 1)
  assert.equal(store.putCalls, 1)
  assert.equal((await store.listForSession('session-1')).length, 1)
})
