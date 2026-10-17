import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  ConversationAgentNotice,
  type ConversationAgentProjection,
} from '@shared/conversation/ConversationAgent'
import {
  ConversationScriptNotice,
  type ConversationScriptProjection,
} from '@shared/conversation/ConversationScript'
import { ConversationTextNotice } from '@shared/conversation/ConversationText'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDisk,
} from '@/hooks/chat/state/session/chatSessionPersistence'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'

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
  session = script(session, { id: 'conversation:script:run-1:turn-1:1', status: 'succeeded' })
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

void test('reopening terminal history stops orphan card timers while pending interactions remain resumable', () => {
  const session = script(createSession(), { status: 'running', source: 'await shell.run()' })
  for (const status of [
    'idle',
    'completed',
    'failed',
    'aborted',
    'awaiting-input',
    'awaiting-confirmation',
  ] as const) {
    const stored = JSON.parse(
      serializeSessionForDisk({ ...session, runtime: { ...session.runtime, status } })
    )
    const restored = restoreSessionFromDisk(stored)
    const block = restored.messages[0]?.blocks[0]
    assert.equal(
      block?.type === 'script-execution' && block.status,
      status.startsWith('awaiting-') ? 'running' : 'cancelled'
    )
  }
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

const agentBase: ConversationAgentProjection = {
  id: 'conversation:agent:execution-1:job-1:0',
  anchorId: 'conversation:script:run-1:turn-1:0',
  task: '数一数根目录的文件\n只数第一层',
  profile: 'worker',
  status: 'running',
  answer: '',
  error: null,
  startedAt: 1_000,
  updatedAt: 1_000,
}
const agentThread = (session: Session, changes: Partial<ConversationAgentProjection> = {}) =>
  applyNoticeToSession(session, {
    type: 'notice',
    kind: ConversationAgentNotice,
    payload: { ...agentBase, ...changes },
  })

void test('a sub-agent notice becomes a worker thread anchored to its script card and updates in place', () => {
  let session = script(createSession(), { status: 'running', source: 'await agents.start()' })
  session = agentThread(session)
  const done = { status: 'completed' as const, answer: '根目录下有 3 个文件。', updatedAt: 2_000 }
  session = agentThread(session, done)
  assert.deepEqual(agentThread(session, done).workerThreads, session.workerThreads)
  // 线程不进消息，消息里只有脚本卡
  assert.deepEqual(blockTypes(session), ['script-execution'])
  assert.equal(session.workerThreads.length, 1)
  const [thread] = session.workerThreads
  assert.equal(thread?.anchorId, 'conversation:script:run-1:turn-1:0')
  assert.equal(thread?.title, '数一数根目录的文件')
  assert.equal(thread?.input, '数一数根目录的文件\n只数第一层')
  assert.equal(thread?.output, '根目录下有 3 个文件。')
  assert.equal(thread?.status, 'completed')
  assert.equal(thread?.subagentType, 'worker')
  assert.equal(thread?.startedAt, 1_000)
  assert.equal(thread?.updatedAt, 2_000)
})

void test('worker threads survive a save and restore; an interrupted restore aborts the running ones', () => {
  const session = agentThread(agentThread(createSession()), {
    id: 'conversation:agent:execution-1:job-2:0',
    status: 'failed',
    error: '配置不存在',
  })
  const saved = JSON.parse(serializeSessionForDisk(session))
  assert.equal(restoreSessionFromDisk(saved).workerThreads[0]?.anchorId, agentBase.anchorId)
  const restored = restoreSessionFromDisk(
    JSON.parse(serializeSessionForDisk({ ...session, isStreaming: true }))
  )
  assert.deepEqual(
    restored.workerThreads.map((thread) => thread.status),
    ['aborted', 'failed']
  )
})

void test('invalid sub-agent notices cannot mutate the session', () => {
  const session = createSession()
  for (const payload of [
    null,
    { ...agentBase, id: 'conversation:script:run-1:turn-1:0' },
    { ...agentBase, status: 'succeeded' },
    { ...agentBase, anchorId: undefined },
    { ...agentBase, startedAt: Number.NaN },
    { ...agentBase, answer: 'x'.repeat(8_001) },
  ]) {
    assert.equal(
      applyNoticeToSession(session, { type: 'notice', kind: ConversationAgentNotice, payload }),
      session
    )
  }
})
