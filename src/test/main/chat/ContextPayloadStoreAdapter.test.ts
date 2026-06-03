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
