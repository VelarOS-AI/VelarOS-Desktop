/**
 * @test-meta
 * title: Context Payload Store Adapter
 * summary: 主进程 · 聊天：验证内容寻址上下文 payload 能落到真实会话 payload store。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ChatContextPayloadStoreAdapter } from '../../../main/storage/chat/ContextPayloadStoreAdapter'
import type { ChatSessionWorkspacePayloadSnapshot } from '../../../shared/types'

type BatchContextPayloadStore = ChatContextPayloadStoreAdapter & {
  findManyByHash?: (
    sessionId: string,
    hashes: readonly string[]
  ) => Promise<Map<string, Awaited<ReturnType<ChatContextPayloadStoreAdapter['put']>>>>
  putMany?: (
    records: ReadonlyArray<Parameters<ChatContextPayloadStoreAdapter['put']>[0]>
  ) => Promise<Array<Awaited<ReturnType<ChatContextPayloadStoreAdapter['put']>>>>
}

test('ChatContextPayloadStoreAdapter stores one content-addressed payload per session hash', async () => {
  let snapshot: ChatSessionWorkspacePayloadSnapshot = {
    sessionId: 'session-1',
    userMessages: {},
    assistantMessages: {},
    toolResults: {},
  }
  const adapter = new ChatContextPayloadStoreAdapter({
    loadSessionPayloads: async () => snapshot,
    saveSessionPayloads: async (next) => {
      snapshot = next
    },
  })

  const stored = await adapter.put({
    sessionId: 'session-1',
    hash: 'hash-1',
    payloadRef: 'ctx-payload:session-1:hash-1',
    toolCallId: 'call_1',
    toolName: 'tool_find',
    serializedResult: '{"ok":true}',
    chars: 11,
    createdAt: 123,
  })
  const duplicate = await adapter.put({
    ...stored,
    toolCallId: 'call_2',
    createdAt: 456,
  })

  assert.equal(stored.payloadRef, 'ctx-payload:session-1:hash-1')
  assert.equal(duplicate.toolCallId, 'call_1')
  assert.equal(Object.keys(snapshot.toolResults).length, 1)
  assert.equal(snapshot.toolResults['ctx-payload:session-1:hash-1']?.toolCallId, 'call_1')
  assert.equal((await adapter.findByHash('session-1', 'hash-1'))?.payloadRef, stored.payloadRef)
  assert.equal((await adapter.listForSession('session-1')).length, 1)
})

test('ChatContextPayloadStoreAdapter batches same-session find and put snapshot IO', async () => {
  let loadCalls = 0
  let saveCalls = 0
  let snapshot: ChatSessionWorkspacePayloadSnapshot = {
    sessionId: 'session-1',
    userMessages: {},
    assistantMessages: {},
    toolResults: {
      'ctx-payload:session-1:hash-existing': {
        serializedResult: '{"existing":true}',
        displayResult: '{"existing":true}',
        toolCallId: 'call_existing',
        toolName: 'tool_find',
        payloadRef: 'ctx-payload:session-1:hash-existing',
        hash: 'hash-existing',
      },
    },
  }
  const adapter: BatchContextPayloadStore = new ChatContextPayloadStoreAdapter({
    loadSessionPayloads: async () => {
      loadCalls += 1
      return snapshot
    },
    saveSessionPayloads: async (next) => {
      saveCalls += 1
      snapshot = next
    },
  })

  assert.equal(typeof adapter.findManyByHash, 'function')
  assert.equal(typeof adapter.putMany, 'function')

  const found = await adapter.findManyByHash('session-1', [
    'hash-existing',
    'hash-missing',
  ])

  assert.equal(found.get('hash-existing')?.toolCallId, 'call_existing')
  assert.equal(found.has('hash-missing'), false)
  assert.equal(loadCalls, 1)

  const stored = await adapter.putMany([
    {
      sessionId: 'session-1',
      hash: 'hash-existing',
      payloadRef: 'ctx-payload:session-1:hash-existing',
      toolCallId: 'call_duplicate',
      toolName: 'tool_find',
      serializedResult: '{"existing":true}',
      chars: 17,
      createdAt: 123,
    },
    {
      sessionId: 'session-1',
      hash: 'hash-new-1',
      payloadRef: 'ctx-payload:session-1:hash-new-1',
      toolCallId: 'call_new_1',
      toolName: 'tool_read',
      serializedResult: '{"new":1}',
      chars: 9,
      createdAt: 124,
    },
    {
      sessionId: 'session-1',
      hash: 'hash-new-2',
      payloadRef: 'ctx-payload:session-1:hash-new-2',
      toolCallId: 'call_new_2',
      toolName: 'tool_search',
      serializedResult: '{"new":2}',
      chars: 9,
      createdAt: 125,
    },
  ])

  assert.equal(stored[0]?.toolCallId, 'call_existing')
  assert.equal(stored[1]?.payloadRef, 'ctx-payload:session-1:hash-new-1')
  assert.equal(stored[2]?.payloadRef, 'ctx-payload:session-1:hash-new-2')
  assert.equal(loadCalls, 2)
  assert.equal(saveCalls, 1)
  assert.equal(Object.keys(snapshot.toolResults).length, 3)
})

test('ChatContextPayloadStoreAdapter skips snapshot IO for empty batch find', async () => {
  let loadCalls = 0
  const adapter: BatchContextPayloadStore = new ChatContextPayloadStoreAdapter({
    loadSessionPayloads: async () => {
      loadCalls += 1
      return {
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }
    },
    saveSessionPayloads: async () => undefined,
  })

  const found = await adapter.findManyByHash('session-1', [])

  assert.equal(found.size, 0)
  assert.equal(loadCalls, 0)
})
