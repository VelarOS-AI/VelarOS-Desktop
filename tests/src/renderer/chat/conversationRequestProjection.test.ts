import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  ConversationRequestNotice,
  type ConversationRequestProjection,
} from '@shared/conversation/ConversationRequest'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDiskSnapshot,
} from '@/hooks/chat/state/session/chatSessionPersistence'
import { buildImmediateChatSessionPersistenceFingerprint } from '@/hooks/chat/state/session/chatSessionPersistencePolicy.pure'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'

import {
  createChatSessionDiskEntry,
  restoreChatSessionSnapshot,
} from '../fixtures/chatSessionSnapshot'

const payload: ConversationRequestProjection = {
  id: 'conversation:request:s:one',
  turn: 1,
  repair: 0,
  summary: {
    model: 'model',
    modelTruncated: false,
    fingerprint: '0123456789abcdef',
    inputTokens: 1000,
    precision: 'estimate',
    basis: 'test',
    basisTruncated: false,
    outputTokens: 4096,
    messageCount: 3,
    toolCount: 1,
  },
}
const apply = (session: ReturnType<typeof createSession>, input: unknown = payload) =>
  applyNoticeToSession(session, { type: 'notice', kind: ConversationRequestNotice, payload: input })
void test('request metadata is idempotent and separates repairs and later runs with the same turn number', () => {
  const first = apply(createSession())
  assert.equal(apply(first), first)
  const second = apply(first, { ...payload, id: 'conversation:request:s:repair', repair: 1 })
  const third = apply(second, { ...payload, id: 'conversation:request:s:later' })
  assert.equal(third.turnContexts.length, 3)
  assert.equal(third.messages.length, 0, 'debug evidence does not become conversation content')
})
void test('bounded request metadata retains flags and identity through disk serialization', () => {
  const session = apply(createSession())
  const restored = restoreChatSessionSnapshot(serializeSessionForDiskSnapshot(session))
  assert.deepEqual(restored.turnContexts[0]?.requestSnapshot, payload)
  assert.equal(apply(restored), restored)
})
void test('stored context entries without a sealed request reject the complete restoration', () => {
  const session = apply(createSession())
  const entry = createChatSessionDiskEntry(serializeSessionForDiskSnapshot(session))
  const stored = JSON.parse(entry.data)
  stored.turnContexts = [
    {
      id: 'old',
      timestamp: 1,
      turn: 2,
      roleId: 'coder',
      systemPrompt: 'old prompt',
      promptSegments: [],
      contextPhaseTelemetry: { phase: 'operational' },
    },
    'not-a-context',
    ...stored.turnContexts,
  ]
  const before = JSON.stringify(stored)
  assert.throws(() => restoreSessionFromDisk(stored, entry.payloads), /request snapshot/u)
  assert.equal(JSON.stringify(stored), before)
})

void test('disk request snapshots use the live field and cache limits without repairing corrupt evidence', () => {
  const diskEntry = createChatSessionDiskEntry(
    serializeSessionForDiskSnapshot(apply(createSession()))
  )
  const stored = JSON.parse(diskEntry.data)
  const context = stored.turnContexts[0]
  for (const entry of [
    {
      ...context,
      requestSnapshot: { ...payload, summary: { ...payload.summary, basis: 'x'.repeat(513) } },
    },
    {
      ...context,
      requestSnapshot: { ...payload, summary: { ...payload.summary, inputTokens: '1000' } },
    },
    {
      ...context,
      requestSnapshot: {
        ...payload,
        summary: { ...payload.summary, messages: 'retired request body' },
      },
    },
    { ...context, id: 'different-request' },
    { ...context, turn: 2 },
  ])
    assert.throws(
      () => restoreSessionFromDisk({ ...stored, turnContexts: [entry] }, diskEntry.payloads),
      /request snapshot/u
    )
  stored.turnContexts = Array.from({ length: 24 }, (_, index) => ({
    ...context,
    id: `conversation:request:s:${index}`,
    requestSnapshot: { ...payload, id: `conversation:request:s:${index}` },
  }))
  assert.equal(restoreSessionFromDisk(stored, diskEntry.payloads).turnContexts.length, 24)
  stored.turnContexts.push({
    ...context,
    id: 'conversation:request:s:extra',
    requestSnapshot: { ...payload, id: 'conversation:request:s:extra' },
  })
  assert.throws(() => restoreSessionFromDisk(stored, diskEntry.payloads), /request snapshots/u)
})
void test('new request evidence triggers persistence without an incidental UI event', () => {
  const session = {
    ...createSession(),
    title: 'saved conversation',
    messages: [
      {
        id: 'user',
        role: 'user' as const,
        blocks: [{ type: 'text' as const, text: 'hello' }],
        timestamp: Date.now(),
      },
    ],
  }
  const before = buildImmediateChatSessionPersistenceFingerprint(session)
  assert(before)
  assert.notEqual(buildImmediateChatSessionPersistenceFingerprint(apply(session)), before)
})
void test('request cache remains bounded and malformed notices are ignored', () => {
  let session = createSession()
  for (let i = 0; i < 30; i++)
    session = apply(session, { ...payload, id: `conversation:request:s:${i}` })
  assert.equal(session.turnContexts.length, 24)
  assert.equal(session.turnContexts[0]?.id, 'conversation:request:s:6')
  for (const value of [
    null,
    {},
    { ...payload, turn: 0 },
    { ...payload, repair: -1 },
    { ...payload, summary: { ...payload.summary, basis: 'x'.repeat(513) } },
    { ...payload, summary: { ...payload.summary, model: 'x'.repeat(513) } },
    { ...payload, summary: { ...payload.summary, fingerprint: 'invalid' } },
    { ...payload, summary: { ...payload.summary, inputTokens: null } },
    { ...payload, summary: { ...payload.summary, messageCount: -1 } },
    { ...payload, summary: { ...payload.summary, toolCount: 1.5 } },
    { ...payload, summary: { ...payload.summary, outputTokens: 0 } },
    { ...payload, summary: { ...payload.summary, messages: 'old full request' } },
    { ...payload, request: 'unexpected complete request' },
    { ...payload, summary: { ...payload.summary, inputTokens: '1000' } },
  ])
    assert.equal(apply(session, value), session)
})
