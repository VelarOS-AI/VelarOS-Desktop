import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatPersistedMessageEnvelope } from '@velaros/ipc'
import { isConversationTurnInputMessage, isRunGuidanceMessage } from '@velaros/ipc/protocol'

import { restoreDesktopConversationMessages } from '../../../../src/shared/conversation/DesktopChatPersistenceAdapter'

const base: ChatPersistedMessageEnvelope = {
  id: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: 'current message' }],
  timestamp: 1,
}

void test('missing user semantics are rejected instead of inferred from guidance status', () => {
  for (const guidanceStatus of [undefined, 'sent', 'applied', 'awaiting-decision']) {
    const message = { ...base, guidanceStatus }
    assert.equal(isConversationTurnInputMessage(message), false)
    assert.equal(isRunGuidanceMessage(message), false)
    assert.throws(() => restoreDesktopConversationMessages([message]), /Unsupported persisted/)
  }
})

void test('current user semantics and assistant messages round trip without rewriting', () => {
  const messages = [
    ...['turn-input', 'run-guidance', 'interaction-reply', 'system-notice'].map(
      (conversationKind) => ({ ...base, conversationKind })
    ),
    { ...base, role: 'assistant' },
    { ...base, role: 'assistant', conversationKind: 'assistant-output' },
  ]
  assert.deepEqual(restoreDesktopConversationMessages(messages), messages)
  for (const message of messages)
    assert.equal(restoreDesktopConversationMessages([message])[0], message)
})

void test('invalid or contradictory role and semantics pairs are rejected without coercion', () => {
  for (const message of [
    { ...base, conversationKind: 'assistant-output' },
    { ...base, conversationKind: ['turn-input'] },
    { ...base, conversationKind: 'retired-kind' },
    { ...base, role: 'assistant', conversationKind: 'run-guidance' },
  ]) {
    const before = JSON.stringify(message)
    assert.throws(() => restoreDesktopConversationMessages([message]), /Unsupported persisted/)
    assert.equal(JSON.stringify(message), before)
  }
})

void test('a malformed known block rejects the whole recovered message list without dropping data', () => {
  for (const block of [
    { type: 'text', text: 123 },
    { type: 'thinking', text: [] },
    { type: 'script-execution', id: 'script' },
    {
      type: 'interaction',
      id: 'question',
      kind: 'form',
      message: 'Choose',
      status: 'pending',
      fields: [{ id: 'field', label: 'Label', kind: {} }],
    },
    { type: 'widget', id: 'widget', title: 'Preview', code: '<p>Answer</p>', height: 'auto' },
  ]) {
    const messages = [
      { ...base, role: 'assistant' },
      { ...base, role: 'assistant', id: 'bad', blocks: [block] },
    ]
    const before = JSON.stringify(messages)
    assert.throws(() => restoreDesktopConversationMessages(messages), /Unsupported persisted/)
    assert.equal(JSON.stringify(messages), before)
  }
})
