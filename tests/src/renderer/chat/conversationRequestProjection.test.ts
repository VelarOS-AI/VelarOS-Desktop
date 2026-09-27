import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  ConversationRequestNotice,
  type ConversationRequestProjection,
} from '@shared/conversation/ConversationRequest'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDisk,
} from '@/hooks/chat/state/session/chatSessionPersistence'
import { buildImmediateChatSessionPersistenceFingerprint } from '@/hooks/chat/state/session/chatSessionPersistencePolicy.pure'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'

const payload: ConversationRequestProjection = {
  id: 'conversation:request:s:one',
  turn: 1,
  repair: 0,
  summary: {
    model: 'model',
    fingerprint: 'fp',
    inputTokens: 1000,
    precision: 'estimate',
    basis: 'test',
    outputTokens: 4096,
    system: 'system',
    messages: '[{"role":"user","content":"input"}]',
    systemTruncated: false,
    messagesTruncated: true,
    mediaOmitted: true,
  },
}
const apply = (session: ReturnType<typeof createSession>, input: unknown = payload) =>
  applyNoticeToSession(session, { type: 'notice', kind: ConversationRequestNotice, payload: input })
void test('sealed requests are idempotent and separate repairs and later runs with the same turn number', () => {
  const first = apply(createSession())
  assert.equal(apply(first), first)
  const second = apply(first, { ...payload, id: 'conversation:request:s:repair', repair: 1 })
  const third = apply(second, { ...payload, id: 'conversation:request:s:later' })
  assert.equal(third.turnContexts.length, 3)
  assert.equal(third.messages.length, 0, 'debug evidence does not become conversation content')
})
void test('sealed context snapshots retain flags and identity through disk serialization', () => {
  const session = apply(createSession())
  const restored = restoreSessionFromDisk(JSON.parse(serializeSessionForDisk(session)))
  assert.deepEqual(restored.turnContexts[0]?.requestSnapshot, payload)
  assert.equal(apply(restored), restored)
})
void test('old turn contexts read back with only their request summary and runtime model', () => {
  const session = apply(createSession())
  const stored = JSON.parse(serializeSessionForDisk(session))
  const runtimeModel = {
    provider: 'openrouter',
    model: 'auto',
    providerModel: 'openai/gpt-5.5',
    resolutionSource: 'chat-config',
  }
  stored.turnContexts = [
    {
      id: 'old',
      timestamp: 1,
      turn: 2,
      roleId: 'coder',
      systemPrompt: 'old prompt',
      promptSegments: [],
      contextPhaseTelemetry: { phase: 'operational' },
      roleRuntimeModel: runtimeModel,
    },
    'not-a-context',
    ...stored.turnContexts,
  ]
  const restored = restoreSessionFromDisk(stored)
  assert.deepEqual(restored.turnContexts[0], {
    id: 'old',
    timestamp: 1,
    turn: 2,
    roleRuntimeModel: runtimeModel,
  })
  assert.equal(restored.turnContexts.length, 2)
  assert.deepEqual(restored.turnContexts[1]?.requestSnapshot, payload)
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
    { ...payload, summary: { ...payload.summary, system: 'x'.repeat(8001) } },
    { ...payload, summary: { ...payload.summary, inputTokens: '1000' } },
  ])
    assert.equal(apply(session, value), session)
})
