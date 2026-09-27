import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ConversationTextNotice } from '@shared/conversation/ConversationText'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { restoreSessionFromDisk } from '@/hooks/chat/state/session/chatSessionPersistence'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'
import { applyStreamStateToSession } from '@/hooks/chat/state/stream/chatStreamRuntimeState'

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

void test('protocol rejection removes only the preview and retains earlier accepted text', () => {
  const session = project(createSession(), 'preview', 'invalid candidate')
  assert.equal(project(session, 'rejected').messages.length, 0)
  const committed = project(session, 'accepted', 'valid answer')
  assert.deepEqual(project(committed, 'rejected').messages, committed.messages)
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
  const restored = restoreSessionFromDisk({ ...session, executionModes: [], isStreaming: true })
  assert.deepEqual(texts(restored), ['kept'])
  const onlyPreview = project(createSession(), 'preview', 'incomplete')
  assert.equal(
    restoreSessionFromDisk({ ...onlyPreview, executionModes: [], isStreaming: true }).messages
      .length,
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
