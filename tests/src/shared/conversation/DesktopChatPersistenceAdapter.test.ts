import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatPersistedMessageEnvelope } from '@velaros/ipc'
import { isConversationTurnInputMessage, isRunGuidanceMessage } from '@velaros/ipc/protocol'

import {
  packDesktopConversationMessages,
  restoreDesktopConversationMessageGroups,
} from '../../../../src/shared/conversation/DesktopChatPersistenceAdapter'
import type { ProductConversationMessage } from '../../../../src/shared/conversation/ProductConversation'

function restoreMessages(messages: unknown) {
  return restoreDesktopConversationMessageGroups([messages], {})[0]!
}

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
    assert.throws(() => restoreMessages([message]), /Unsupported persisted/)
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
  assert.deepEqual(restoreMessages(messages), messages)
  for (const message of messages) assert.equal(restoreMessages([message])[0], message)
})

void test('invalid or contradictory role and semantics pairs are rejected without coercion', () => {
  for (const message of [
    { ...base, conversationKind: 'assistant-output' },
    { ...base, conversationKind: ['turn-input'] },
    { ...base, conversationKind: 'retired-kind' },
    { ...base, role: 'assistant', conversationKind: 'run-guidance' },
  ]) {
    const before = JSON.stringify(message)
    assert.throws(() => restoreMessages([message]), /Unsupported persisted/)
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
    assert.throws(() => restoreMessages(messages), /Unsupported persisted/)
    assert.equal(JSON.stringify(messages), before)
  }
})

const payloadMessage = (id: string, text = '\ud800你好😀'): ProductConversationMessage => ({
  id,
  role: 'user',
  conversationKind: 'turn-input',
  timestamp: 3,
  blocks: [{ type: 'text', text: 'visible text' }],
  serialized: {
    role: 'user',
    textBlocks: [text],
    toolCalls: [],
    imageAttachments: [
      {
        id: 'image',
        kind: 'image',
        filename: 'clipboard.png',
        mediaType: 'image/png',
        data: 'data-without-any-path',
        size: 21,
      },
    ],
  },
})

void test('one snapshot packs main and worker serialized payloads without losing raw messages or no-path image data', () => {
  const message = payloadMessage('message')
  const worker = { threadId: 'worker', title: 'Worker metadata', messages: [message] }
  const packed = packDesktopConversationMessages([message], [worker])
  assert.equal(Object.hasOwn(packed.messages[0]!, 'serialized'), false)
  assert.equal(Object.hasOwn(packed.workerThreads[0]!.messages[0]!, 'serialized'), false)
  assert.deepEqual(Object.keys(packed.payloads), ['message'])
  assert.equal(packed.workerThreads[0]!.title, 'Worker metadata')
  const wire = JSON.parse(JSON.stringify(packed))
  const [main, detail] = restoreDesktopConversationMessageGroups(
    [wire.messages, wire.workerThreads[0].messages],
    wire.payloads
  )
  assert.deepEqual(main, [message])
  assert.deepEqual(detail, [message])
  assert.equal(main![0]!.serialized!.imageAttachments![0]!.data, 'data-without-any-path')
  assert.equal(message.serialized!.textBlocks[0], '\ud800你好😀')
})

void test('the same ID with new bytes changes its payload and mixed presence rejects before saving', () => {
  const original = payloadMessage('same')
  const first = packDesktopConversationMessages([original], [])
  const updated = payloadMessage('same', 'changed actual bytes')
  const second = packDesktopConversationMessages([updated], [])
  assert.notEqual(first.payloads.same, second.payloads.same)
  const { serialized: _serialized, ...without } = original
  for (const [main, worker] of [
    [original, updated],
    [original, without],
    [without, original],
  ]) {
    assert.throws(
      () => packDesktopConversationMessages([main!], [{ threadId: 'worker', messages: [worker!] }]),
      /Conflicting/
    )
  }
  assert.equal(JSON.parse(first.payloads.same!).textBlocks[0], '\ud800你好😀')
})

void test('special imported message IDs remain own payload keys across JSON and do not alter the record prototype', () => {
  const main = payloadMessage('__proto__')
  const worker = payloadMessage('constructor', 'worker body')
  const packed = packDesktopConversationMessages(
    [main],
    [{ threadId: 'worker', messages: [worker] }]
  )
  assert.equal(Object.getPrototypeOf(packed.payloads), Object.prototype)
  assert.equal(Object.hasOwn(packed.payloads, '__proto__'), true)
  assert.equal(Object.hasOwn(packed.payloads, 'constructor'), true)
  const wire = JSON.parse(JSON.stringify(packed))
  const groups = restoreDesktopConversationMessageGroups(
    [wire.messages, wire.workerThreads[0].messages],
    wire.payloads
  )
  assert.deepEqual(groups, [[main], [worker]])
  assert.deepEqual(
    restoreMessages([{ ...base, id: 'constructor', conversationKind: 'turn-input' }]),
    [{ ...base, id: 'constructor', conversationKind: 'turn-input' }]
  )
})

void test('missing, malformed, unmatched and inline payloads reject the response without partial recovery', () => {
  const packed = packDesktopConversationMessages([payloadMessage('good')], [])
  for (const payloads of [
    undefined,
    null,
    { good: '{' },
    { good: JSON.stringify({ role: 'assistant' }) },
    { good: 1 },
    { ...packed.payloads, extra: packed.payloads.good },
  ]) {
    assert.throws(() =>
      restoreDesktopConversationMessageGroups([packed.messages], payloads as Record<string, string>)
    )
  }
  assert.throws(
    () => restoreDesktopConversationMessageGroups([[payloadMessage('good')]], packed.payloads),
    /Unsupported persisted/
  )
  assert.throws(() => restoreDesktopConversationMessageGroups([], packed.payloads), /Unmatched/)
  assert.deepEqual(restoreDesktopConversationMessageGroups([], {}), [])
})

void test('private serialized message validation stays at the product boundary for saves and reads', () => {
  const valid = { role: 'assistant', textBlocks: ['text'], toolCalls: [] }
  const { serialized: _serialized, ...envelope } = payloadMessage('invalid')
  for (const serialized of [
    { ...valid, textBlocks: [1] },
    { ...valid, toolCalls: [{ toolCallId: 'call', toolName: 'tool', args: [] }] },
    {
      ...valid,
      imageAttachments: [
        { id: 'image', filename: 'image.png', mediaType: 'image/png', data: 'AQID', size: 3 },
      ],
    },
    {
      ...valid,
      imageAttachments: [
        { id: 'image', kind: 'image', filename: 'image.png', mediaType: 'image/png', size: 3 },
      ],
    },
    { ...valid, timestamp: Infinity },
    { ...valid, messageId: 1 },
  ]) {
    assert.throws(
      () =>
        packDesktopConversationMessages(
          [{ ...envelope, serialized } as unknown as ProductConversationMessage],
          []
        ),
      /Unsupported Desktop/
    )
    assert.throws(
      () =>
        restoreDesktopConversationMessageGroups([[envelope]], {
          invalid: JSON.stringify(serialized),
        }),
      /Unsupported persisted/
    )
  }
  const nonFiniteMessage = { ...envelope, timestamp: Infinity }
  assert.throws(
    () => packDesktopConversationMessages([nonFiniteMessage], []),
    /Unsupported Desktop/
  )
  assert.throws(
    () => restoreDesktopConversationMessageGroups([[nonFiniteMessage]], {}),
    /Unsupported persisted/
  )
})
