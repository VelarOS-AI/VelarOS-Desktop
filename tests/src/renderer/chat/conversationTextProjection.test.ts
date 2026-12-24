import { ConversationTextNotice } from '@velaros-ai/host-runtime/ConversationContracts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { serializeSessionForDiskSnapshot } from '@/hooks/chat/state/session/chatSessionPersistence'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'
import { applyStreamStateToSession } from '@/hooks/chat/state/stream/chatStreamRuntimeState'

import { restoreChatSessionSnapshot } from '../fixtures/chatSessionSnapshot'

const project = (
  session: ReturnType<typeof createSession>,
  phase: 'preview' | 'accepted' | 'rejected',
  text = '',
  turnId = 'turn-1'
) =>
  applyNoticeToSession(session, {
    type: 'notice',
    kind: ConversationTextNotice,
    payload: { id: `conversation:run-1:${turnId}`, runId: 'run-1', turnId, phase, text },
  })

const texts = (session: ReturnType<typeof createSession>) =>
  session.messages.flatMap((message) =>
    message.blocks.map((block) => (block.type === 'text' ? block.text : block.type))
  )

void test('streamed previews replace atomically with the accepted answer and replay stays idempotent', () => {
  let session = project(createSession(), 'preview', 'Hello')
  session = project(session, 'preview', 'Hello world')
  assert.equal(session.messages.length, 1)
  assert.deepEqual(texts(session), ['Hello world'])
  session = project(session, 'accepted', 'Hello world!')
  assert.equal(session.messages[0]?.id, 'conversation:run:run-1')
  assert.deepEqual(texts(session), ['Hello world!'])
  assert.deepEqual(project(session, 'accepted', 'Hello world!').messages, session.messages)
  assert.deepEqual(project(session, 'preview', 'late preview').messages, session.messages)
})

void test('every turn of one run lands in the same assistant message, in order', () => {
  let session = project(createSession(), 'accepted', 'first', 'turn-1')
  session = project(session, 'preview', 'second', 'turn-2')
  session = project(session, 'accepted', 'second!', 'turn-2')
  assert.equal(session.messages.length, 1)
  assert.deepEqual(texts(session), ['first', 'second!'])
})

void test('tool protocol rejection retains ordinary text and links without changing earlier text', () => {
  const session = project(createSession(), 'preview', '[report](file:///tmp/report.xlsx)')
  const rejected = project(session, 'rejected')
  assert.deepEqual(texts(rejected), ['[report](file:///tmp/report.xlsx)'])
  assert.equal(
    rejected.messages[0]?.blocks[0]?.type === 'text' && rejected.messages[0].blocks[0].preview,
    undefined
  )
  assert.deepEqual(project(rejected, 'rejected').messages, rejected.messages)
  assert.deepEqual(project(rejected, 'preview', 'stale text').messages, rejected.messages)
  const restored = restoreChatSessionSnapshot(
    serializeSessionForDiskSnapshot({ ...rejected, isStreaming: false })
  )
  assert.deepEqual(restored.messages, JSON.parse(JSON.stringify(rejected.messages)))
  const committed = project(session, 'accepted', 'valid answer')
  assert.deepEqual(project(committed, 'rejected').messages, committed.messages)
})

void test('recovery can restore a rejected full preview without its earlier streaming events', () => {
  const session = project(createSession(), 'rejected', 'unaccepted reply')
  assert.deepEqual(texts(session), ['unaccepted reply'])
  assert.equal(
    session.messages[0]?.blocks[0]?.type === 'text' && session.messages[0].blocks[0].preview,
    undefined
  )
})

void test('interruption and startup remove unaccepted previews but keep accepted turns', () => {
  const session = project(
    project(createSession(), 'accepted', 'kept', 'turn-1'),
    'preview',
    'incomplete answer',
    'turn-2'
  )
  const stopped = applyStreamStateToSession(session, {
    kind: 'aborted',
    message: 'stopped',
  }).session
  assert.deepEqual(texts(stopped), ['kept'])
  const restored = restoreChatSessionSnapshot(
    serializeSessionForDiskSnapshot({ ...session, isStreaming: true })
  )
  assert.deepEqual(texts(restored), ['kept'])
  const onlyPreview = project(createSession(), 'preview', 'incomplete')
  assert.equal(
    restoreChatSessionSnapshot(
      serializeSessionForDiskSnapshot({ ...onlyPreview, isStreaming: true })
    ).messages.length,
    0
  )
})

void test('malformed platform notices cannot modify conversation messages', () => {
  const session = createSession()
  for (const payload of [
    { id: 'unrelated', runId: 'run-1', turnId: 'turn-1', phase: 'accepted', text: 'bad' },
    { id: 'conversation:run-1:turn-1', phase: 'accepted', text: 'no run identity' },
  ])
    assert.equal(
      applyNoticeToSession(session, { type: 'notice', kind: ConversationTextNotice, payload }),
      session
    )
})
