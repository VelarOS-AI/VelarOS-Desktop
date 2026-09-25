import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createSession } from '@hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDisk,
} from '@hooks/chat/state/session/chatSessionPersistence'
import { applyNoticeToSession } from '@hooks/chat/state/stream/chatStreamConversationState'
import {
  ConversationScriptNotice,
  type ConversationScriptProjection,
} from '@shared/conversation/ConversationScript'
import { ConversationTextNotice } from '@shared/conversation/ConversationText'

type Session = ReturnType<typeof createSession>

const base: ConversationScriptProjection = {
  kind: 'execute',
  id: 'conversation:script:run-1:turn-1:0',
  runId: 'run-1',
  turnId: 'turn-1',
  status: 'writing',
  source: '',
  sourceTruncated: false,
  calls: [],
  error: null,
  durationMs: null,
}
const call = {
  moduleId: 'velaros:shell',
  operation: 'run',
  status: 'succeeded' as const,
  effect: 'none' as const,
  input: '{"command":"sw_vers"}',
  output: '{"stdout":"26.3.1"}',
  inputTruncated: false,
  outputTruncated: false,
}
const script = (session: Session, changes: Partial<ConversationScriptProjection> = {}) =>
  applyNoticeToSession(session, {
    type: 'notice',
    kind: ConversationScriptNotice,
    payload: { ...base, ...changes },
  })
const text = (session: Session, turnId: string, value: string) =>
  applyNoticeToSession(session, {
    type: 'notice',
    kind: ConversationTextNotice,
    payload: {
      id: `conversation:run-1:${turnId}`,
      runId: 'run-1',
      turnId,
      phase: 'accepted',
      text: value,
    },
  })
const blockTypes = (session: Session) =>
  session.messages.flatMap((message) => message.blocks.map((block) => block.type))

void test('a script card moves from writing to its result in place and replay is idempotent', () => {
  // 每条 notice 都是整张卡的快照，不是增量补丁。
  const running = { status: 'running' as const, source: '// 查系统版本\nawait shell.run()' }
  let session = script(createSession())
  session = script(session, running)
  session = script(session, { ...running, status: 'succeeded', calls: [call] })
  assert.equal(session.messages.length, 1)
  assert.equal(session.messages[0]?.id, 'conversation:run:run-1')
  const block = session.messages[0]?.blocks[0]
  if (block?.type !== 'script-execution') throw new Error('missing script card')
  assert.equal(block.status, 'succeeded')
  assert.equal(block.source, '// 查系统版本\nawait shell.run()')
  assert.deepEqual(block.calls[0], {
    module: 'velaros:shell',
    operation: 'run',
    status: 'succeeded',
    effect: 'none',
    input: '{"command":"sw_vers"}',
    output: '{"stdout":"26.3.1"}',
    inputTruncated: false,
    outputTruncated: false,
  })
  assert.deepEqual(
    script(session, { ...running, status: 'succeeded', calls: [call] }).messages,
    session.messages
  )
})

void test('turn text and script cards of one run share a single message in arrival order', () => {
  let session = text(createSession(), 'turn-1', '先查一下系统版本。')
  session = script(session, { status: 'succeeded', calls: [call] })
  session = text(session, 'turn-2', '这台电脑运行的是 macOS 26.3.1。')
  assert.equal(session.messages.length, 1)
  assert.deepEqual(blockTypes(session), ['text', 'script-execution', 'text'])
})

void test('script cards and failures survive a real save and restore round trip', () => {
  let session = script(createSession(), {
    status: 'failed',
    source: 'import os from "os"',
    error: '脚本导入了没有授权的模块：os',
  })
  session = script(session, { id: 'conversation:script:run-1:turn-1:1', status: 'running' })
  const restored = restoreSessionFromDisk(JSON.parse(serializeSessionForDisk(session)))
  assert.deepEqual(
    JSON.parse(JSON.stringify(restored.messages)),
    JSON.parse(JSON.stringify(session.messages))
  )
  assert.match(JSON.stringify(restored.messages), /没有授权的模块/)
})

void test('a rejected turn withdraws its card and an interrupted restore settles unfinished ones', () => {
  let session = script(createSession(), { status: 'running', source: 'await shell.run()' })
  session = script(session, { id: 'conversation:script:run-1:turn-1:1', status: 'writing' })
  const withdrawn = script(session, {
    id: 'conversation:script:run-1:turn-1:1',
    status: 'discarded',
  })
  assert.deepEqual(
    withdrawn.messages[0]?.blocks.map((block) => block.type === 'script-execution' && block.id),
    ['conversation:script:run-1:turn-1:0']
  )
  const stored = JSON.parse(serializeSessionForDisk({ ...session, isStreaming: true }))
  const restored = restoreSessionFromDisk(stored)
  assert.deepEqual(
    restored.messages[0]?.blocks.map((block) => block.type === 'script-execution' && block.status),
    ['cancelled', 'cancelled']
  )
})

void test('invalid script notices cannot mutate conversation history', () => {
  const session = createSession()
  for (const payload of [
    null,
    {},
    { ...base, id: 'other' },
    { ...base, status: 'done' },
    { ...base, error: undefined },
    { ...base, kind: 'blobs' },
    { ...base, calls: [{ ...call, output: 'x'.repeat(6001) }] },
  ]) {
    assert.equal(
      applyNoticeToSession(session, { type: 'notice', kind: ConversationScriptNotice, payload }),
      session
    )
  }
})

void test('observe cards keep their kind, and cards replayed from logs before kinds existed read as execute', () => {
  const kinds = (session: Session) =>
    session.messages.flatMap((message) =>
      message.blocks.flatMap((block) => (block.type === 'script-execution' ? [block.kind] : []))
    )
  const observed = script(createSession(), { kind: 'observe', status: 'succeeded' })
  assert.deepEqual(kinds(observed), ['observe'])
  const { kind: _kind, ...legacy } = base
  const replayed = applyNoticeToSession(createSession(), {
    type: 'notice',
    kind: ConversationScriptNotice,
    payload: legacy,
  })
  assert.deepEqual(kinds(replayed), ['execute'])
})
