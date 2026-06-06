/**
 * @test-meta
 * title: chat execution DVD trigger
 * summary: main · resolves user message boundary for DVD recordings.
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveExecutionDvdTriggerMessage } from '../../../main/chat/ExecutionCoordinator'
import type { ChatSendRequest } from '../../../shared/types'

function request(messages: ChatSendRequest['messages']): ChatSendRequest {
  return {
    sessionId: 'session-1',
    messages,
  }
}

test('dvd trigger message id resolves to the latest user serialized message id', () => {
  const message = resolveExecutionDvdTriggerMessage(
    request([
      { role: 'user', messageId: 'message-1', textBlocks: ['a'], toolCalls: [] },
      { role: 'assistant', messageId: 'assistant-1', textBlocks: ['b'], toolCalls: [] },
      { role: 'user', messageId: 'message-2', textBlocks: ['c'], toolCalls: [] },
    ])
  )

  assert.equal(message?.messageId, 'message-2')
})

test('dvd trigger message id is null when no user message id is available', () => {
  assert.equal(
    resolveExecutionDvdTriggerMessage(
      request([{ role: 'assistant', messageId: 'assistant-1', textBlocks: ['b'], toolCalls: [] }])
    ),
    null
  )
})
