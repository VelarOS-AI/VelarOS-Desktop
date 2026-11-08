import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ConversationAgentNotice } from '@shared/conversation/ConversationAgent'
import {
  ConversationScriptNotice,
  type ConversationScriptProjection,
} from '@shared/conversation/ConversationScript'
import type { ChatWorkerThread, StoredChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDiskSnapshot,
} from '@/hooks/chat/state/session/chatSessionPersistence'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'

import {
  createChatSessionDiskEntry,
  restoreChatSessionSnapshot,
} from '../../../../fixtures/chatSessionSnapshot'

const script: ConversationScriptProjection = {
  id: 'conversation:script:run:turn:0',
  kind: 'execute',
  runId: 'run',
  turnId: 'turn',
  status: 'succeeded',
  source: '1 + 1',
  sourceTruncated: false,
  calls: [],
  error: null,
  durationMs: 1,
}
const agent = {
  id: 'conversation:agent:execution:worker:0',
  agentId: 'stable-worker',
  anchorId: null,
  task: 'Current task',
  profile: 'worker',
  phase: 'synthesizing',
  activity: [],
  status: 'completed',
  answer: 'Done',
  error: null,
  startedAt: 1,
  updatedAt: 2,
}

void test('script notices require the current kind and duration fields', () => {
  const session = createSession()
  for (const field of ['kind', 'durationMs']) {
    const payload: Record<string, unknown> = { ...script }
    delete payload[field]
    assert.strictEqual(
      applyNoticeToSession(session, {
        type: 'notice',
        kind: ConversationScriptNotice,
        payload,
      }),
      session
    )
  }
  assert.equal(
    applyNoticeToSession(session, {
      type: 'notice',
      kind: ConversationScriptNotice,
      payload: script,
    }).messages.length,
    1
  )
})

void test('agent notices cannot synthesize a stable identity from an execution-card id', () => {
  const session = createSession()
  const { agentId: _agentId, ...payload } = agent
  assert.strictEqual(
    applyNoticeToSession(session, {
      type: 'notice',
      kind: ConversationAgentNotice,
      payload,
    }),
    session
  )
})

void test('saved agent activations require their stable identity', () => {
  const session = applyNoticeToSession(createSession(), {
    type: 'notice',
    kind: ConversationAgentNotice,
    payload: agent,
  })
  const entry = createChatSessionDiskEntry(serializeSessionForDiskSnapshot(session))
  const stored = JSON.parse(entry.data) as StoredChatSession
  const thread = stored.workerThreads?.[0]
  assert.ok(thread)
  delete (thread as Partial<ChatWorkerThread>).agentId
  assert.throws(() => restoreSessionFromDisk(stored, entry.payloads), /agent identity/u)
})

void test('corrupt worker messages cannot disappear during a complete session restore', () => {
  const session = applyNoticeToSession(createSession(), {
    type: 'notice',
    kind: ConversationAgentNotice,
    payload: agent,
  })
  const snapshot = serializeSessionForDiskSnapshot(session)
  snapshot.workerThreads[0]!.messages = [
    { id: 'valid', role: 'assistant', timestamp: 1, blocks: [{ type: 'text', text: 'Answer' }] },
    { id: 'bad', role: 'assistant', timestamp: 2, blocks: [{ type: 'text', text: 123 }] },
  ]
  const before = JSON.stringify(snapshot)
  assert.throws(() => restoreChatSessionSnapshot(snapshot), /Unsupported persisted/)
  assert.equal(JSON.stringify(snapshot), before)
})

void test('notice discriminants reject JSON arrays and objects without coercing or throwing', () => {
  const session = createSession()
  const interaction = {
    id: 'question',
    runId: 'run',
    kind: 'choice',
    status: 'pending',
    message: 'Choose',
  }
  for (const malformed of [['running'], { toString: null }, null, 1]) {
    for (const [kind, payload] of [
      [ConversationScriptNotice, { ...script, status: malformed }],
      [ConversationScriptNotice, { ...script, kind: malformed }],
      [ConversationScriptNotice, { ...script, blobName: malformed }],
      [ConversationAgentNotice, { ...agent, phase: malformed }],
      [ConversationAgentNotice, { ...agent, status: malformed }],
      ['conversation-interaction', { ...interaction, kind: malformed }],
      ['conversation-interaction', { ...interaction, status: malformed }],
    ] as const) {
      assert.strictEqual(applyNoticeToSession(session, { type: 'notice', kind, payload }), session)
    }
  }
  assert.equal(
    applyNoticeToSession(session, {
      type: 'notice',
      kind: 'conversation-interaction',
      payload: interaction,
    }).messages.length,
    1
  )
})
