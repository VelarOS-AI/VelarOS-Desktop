import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSession } from '@hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDisk,
} from '@hooks/chat/state/session/chatSessionPersistence'
import { applyNoticeToSession } from '@hooks/chat/state/stream/chatStreamToolState'
import {
  ConversationExecutionNotice,
  type ConversationExecutionProjection,
} from '@shared/conversation/ConversationExecution'

const summary: ConversationExecutionProjection['summary'] = {
  moduleId: 'velaros:project',
  operation: 'edit',
  status: 'pending',
  effect: 'unknown',
  input: '{"path":"hello.txt"}',
  output: '',
  inputTruncated: false,
  outputTruncated: false,
}
const notice = (changes: Partial<typeof summary> = {}) => ({
  type: 'notice' as const,
  kind: ConversationExecutionNotice,
  payload: { id: 'conversation:execution:s:call', summary: { ...summary, ...changes } },
})
void test('pending and cancelled receipts remain explicit text rather than successful tool cards', () => {
  for (const status of ['pending', 'cancelled'] as const) {
    const session = applyNoticeToSession(createSession(), notice({ status }))
    assert.equal(session.messages[0]?.blocks[0]?.type, 'text')
    assert.match(
      JSON.stringify(session.messages),
      new RegExp(status === 'pending' ? '尚无完成回执' : '已取消')
    )
  }
})
void test('settled receipts replace their earlier observation and replay remains idempotent', () => {
  let session = applyNoticeToSession(createSession(), notice())
  session = applyNoticeToSession(
    session,
    notice({ status: 'succeeded', effect: 'committed', output: 'saved' })
  )
  assert.equal(session.messages.length, 1)
  const block = session.messages[0]?.blocks[0]
  assert.equal(block?.type, 'tool-call')
  if (block?.type !== 'tool-call') throw new Error('missing execution card')
  assert.equal(block.isRunning, false)
  assert.deepEqual(block.result, { output: 'saved', effect: '已提交变更' })
  assert.deepEqual(
    applyNoticeToSession(
      session,
      notice({ status: 'succeeded', effect: 'committed', output: 'saved' })
    ).messages,
    session.messages
  )
})
void test('execution cards and unresolved evidence survive a real save and restore round trip', () => {
  let session = applyNoticeToSession(
    createSession(),
    notice({ status: 'failed', output: 'write failed', outputTruncated: true })
  )
  session = applyNoticeToSession(session, {
    ...notice(),
    payload: { ...notice().payload, id: 'conversation:execution:s:other' },
  })
  const restored = restoreSessionFromDisk(JSON.parse(serializeSessionForDisk(session)))
  assert.deepEqual(
    JSON.parse(JSON.stringify(restored.messages)),
    JSON.parse(JSON.stringify(session.messages))
  )
  assert.match(JSON.stringify(restored.messages), /内容已截断/)
  assert.match(JSON.stringify(restored.messages), /write failed/)
  assert.match(JSON.stringify(restored.messages), /尚无完成回执/)
})
void test('invalid execution notices cannot mutate conversation history', () => {
  const session = createSession()
  for (const payload of [
    null,
    {},
    { ...notice().payload, id: 'other' },
    { ...notice().payload, summary: { ...summary, status: 'done' } },
    { ...notice().payload, summary: { ...summary, output: 'x'.repeat(6001) } },
  ]) {
    assert.equal(applyNoticeToSession(session, { ...notice(), payload }), session)
  }
})
