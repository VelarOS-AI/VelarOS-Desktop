import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createSession } from '@hooks/chat/state/session/chatSessionFactories'
import { restoreSessionFromDisk } from '@hooks/chat/state/session/chatSessionPersistence'
import { applyNoticeToSession } from '@hooks/chat/state/stream/chatStreamToolState'
import { applyStreamStateToSession } from '@hooks/chat/state/stream/chatStreamRuntimeState'
import { ConversationTextNotice } from '@shared/conversation/ConversationText'

const project = (
  session: ReturnType<typeof createSession>,
  phase: 'preview' | 'accepted' | 'rejected',
  text = ''
) =>
  applyNoticeToSession(session, {
    type: 'notice',
    kind: ConversationTextNotice,
    payload: { id: 'conversation:run:turn', phase, text },
  })

void test('streamed previews replace atomically with the accepted answer and replay stays idempotent', () => {
  let session = project(createSession(), 'preview', 'Hello')
  session = project(session, 'preview', 'Hello world')
  assert.equal(session.messages.length, 1)
  assert.deepEqual(
    session.messages[0]?.blocks.map((block) => (block.type === 'text' ? block.text : '')),
    ['Hello world']
  )
  session = project(session, 'accepted', 'Hello world!')
  assert.equal(session.messages[0]?.id, 'conversation:run:turn')
  assert.deepEqual(project(session, 'accepted', 'Hello world!').messages, session.messages)
  assert.deepEqual(project(session, 'preview', 'late preview').messages, session.messages)
})

void test('protocol rejection removes only the preview and retains earlier accepted messages', () => {
  const session = project(createSession(), 'preview', 'invalid candidate')
  assert.equal(project(session, 'rejected').messages.length, 0)
  const committed = project(session, 'accepted', 'valid answer')
  assert.deepEqual(project(committed, 'rejected').messages, committed.messages)
})

void test('interruption and startup remove unaccepted previews', () => {
  const session = project(createSession(), 'preview', 'incomplete answer')
  const stopped = applyStreamStateToSession(session, {
    kind: 'aborted',
    message: 'stopped',
  }).session
  assert.equal(stopped.messages.length, 0)
  const restored = restoreSessionFromDisk({ ...session, executionModes: [], isStreaming: true })
  assert.equal(restored.messages.length, 0)
})

void test('malformed platform notices cannot modify conversation messages', () => {
  const session = createSession()
  assert.equal(
    applyNoticeToSession(session, {
      type: 'notice',
      kind: ConversationTextNotice,
      payload: { id: 'unrelated', phase: 'accepted', text: 'bad' },
    }),
    session
  )
})
