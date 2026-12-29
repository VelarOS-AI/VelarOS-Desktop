import {
  ConversationAgentNotice,
  type ConversationAgentProjection,
  ConversationScriptNotice,
  type ConversationScriptProjection,
  ConversationTextNotice,
} from '@velaros-ai/host-runtime/ConversationContracts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { groupWorkerThreadsByTranscriptAnchor } from '@velaros-ai/ui/conversation'

import { workerThreadConversation } from '@/components/chat/conversation/worker-threads/workerThreadConversation.pure'
import { getWorkerThreadSummaryText } from '@/components/chat/conversation/worker-threads/workerThreadPresentation.pure'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDiskSnapshot,
} from '@/hooks/chat/state/session/chatSessionPersistence'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'
import { translateMessage } from '@/i18n/core/i18n.shared'
import {
  projectConversationWorkerThreadForUi,
  projectProductConversationMessagesForUi,
} from '@/runtime/conversation/projectProductConversationForUi'
import { formatWorkerThreadAgentLabel } from '@/utils/chat/workerThreadDisplay.utils'

import {
  createChatSessionDiskEntry,
  restoreChatSessionSnapshot,
} from '../fixtures/chatSessionSnapshot'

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

void test('execution clock survives notices, saved sessions and invalid timestamp rejection', () => {
  const running = script(createSession(), { status: 'running', startedAt: 12_000 })
  const saved = restoreChatSessionSnapshot(serializeSessionForDiskSnapshot(running))
  const block = saved.messages[0]?.blocks[0]
  assert.equal(block?.type, 'script-execution')
  if (block?.type === 'script-execution') assert.equal(block.startedAt, 12_000)
  for (const startedAt of [-1, NaN, Infinity])
    assert.equal(script(running, { status: 'running', startedAt }), running)
})

void test('a script card moves from writing to its result in place and replay is idempotent', () => {
  // 每条 notice 都是整张卡的快照，不是增量补丁。
  const running = { status: 'running' as const, source: '// 查系统版本\nawait shell.run()' }
  let session = script(createSession())
  session = script(session, { ...running, status: 'queued' })
  assert.equal(
    session.messages[0]?.blocks[0]?.type === 'script-execution' &&
      session.messages[0].blocks[0].status,
    'queued'
  )
  const queuedReplay = script(session, { ...running, status: 'queued' })
  assert.deepEqual(queuedReplay.messages, session.messages)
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
  const restored = restoreChatSessionSnapshot(serializeSessionForDiskSnapshot(session))
  assert.deepEqual(
    JSON.parse(JSON.stringify(restored.messages)),
    JSON.parse(JSON.stringify(session.messages))
  )
  assert.match(JSON.stringify(restored.messages), /没有授权的模块/)
})

void test('a rejected turn withdraws its card and an interrupted restore settles unfinished ones', () => {
  let session = script(createSession(), { status: 'running', source: 'await shell.run()' })
  session = script(session, { id: 'conversation:script:run-1:turn-1:1', status: 'queued' })
  const withdrawn = script(session, {
    id: 'conversation:script:run-1:turn-1:1',
    status: 'discarded',
  })
  assert.deepEqual(
    withdrawn.messages[0]?.blocks.map((block) => block.type === 'script-execution' && block.id),
    ['conversation:script:run-1:turn-1:0']
  )
  const snapshot = serializeSessionForDiskSnapshot({ ...session, isStreaming: true })
  const restored = restoreChatSessionSnapshot(snapshot)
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
    const snapshot = serializeSessionForDiskSnapshot({
      ...session,
      runtime: { ...session.runtime, status },
    })
    const restored = restoreChatSessionSnapshot(snapshot)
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
    { ...base, kind: 'unknown-kind' },
    { ...base, calls: [{ ...call, output: 'x'.repeat(6001) }] },
  ]) {
    assert.equal(
      applyNoticeToSession(session, { type: 'notice', kind: ConversationScriptNotice, payload }),
      session
    )
  }
})

void test('observe cards keep their kind; missing kinds are rejected', () => {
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
  assert.deepEqual(kinds(replayed), [])
})

const agentBase: ConversationAgentProjection = {
  id: 'conversation:agent:execution-1:job-1:0',
  agentId: 'job-1',
  phase: 'requesting-model',
  activity: [],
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

void test('agent names are unique per session and survive resume, replay and restart', () => {
  let session = createSession()
  for (let index = 0; index < 32; index++)
    session = agentThread(session, {
      id: `conversation:agent:execution-${index}:job-${index}:0`,
      agentId: `job-${index}`,
    })
  const names = session.workerThreads.map((thread) => thread.agentName)
  assert.equal(new Set(names).size, 32)
  assert.ok(names.every((name) => name && !name.includes('job-')))
  session = restoreChatSessionSnapshot(serializeSessionForDiskSnapshot(session))
  session = agentThread(session, {
    id: 'conversation:agent:later-execution:job-0:0',
    agentId: 'job-0',
    task: '复用审阅者进行第二轮核查',
    model: 'provider/other-model',
  })
  assert.equal(session.workerThreads.at(-1)?.agentName, names[0])
  assert.equal(session.workerThreads.at(-1)?.title, '复用审阅者进行第二轮核查')
  session = agentThread(session, {
    id: 'conversation:agent:execution-1:job-1:0',
    agentId: 'job-1',
    status: 'completed',
  })
  assert.deepEqual(
    session.workerThreads.slice(0, 32).map((thread) => thread.agentName),
    names
  )
  assert.equal(
    agentThread(createSession(), { agentId: 'other-session-agent' }).workerThreads[0]?.agentName,
    names[0]
  )
})

void test('duplicate display names are allocated uniquely and resumed cards share their explicit identity', () => {
  let session = agentThread(createSession())
  session = agentThread(session, { id: 'conversation:agent:execution-1:job-2:0', agentId: 'job-2' })
  session = agentThread(session, { id: 'conversation:agent:execution-2:job-2:0', agentId: 'job-2' })
  const snapshot = serializeSessionForDiskSnapshot(session)
  for (const thread of snapshot.workerThreads) {
    thread.agentName = 'Forge'
  }
  const restored = restoreChatSessionSnapshot(snapshot)
  assert.equal(restored.workerThreads[0]?.agentName, 'Forge')
  assert.notEqual(restored.workerThreads[1]?.agentName, 'Forge')
  assert.equal(restored.workerThreads[1]?.agentName, restored.workerThreads[2]?.agentName)
  assert.equal(restored.workerThreads[1]?.agentId, 'job-2')
  assert.deepEqual(
    restoreChatSessionSnapshot(serializeSessionForDiskSnapshot(restored)).workerThreads,
    restored.workerThreads
  )
})

void test('person names occupy the original agent label across duplicate members, resume and restart', () => {
  const profile = 'c40184da-ad7a-48a3-ac08-8ca18f7cedac'
  let session = agentThread(createSession())
  for (const [agentId, personName] of [
    ['person-job-1', '程墨'],
    ['person-job-2', '程墨'],
    ['person-job-3', 'Atlas'],
  ] as const) {
    session = agentThread(session, {
      id: `conversation:agent:execution:${agentId}:0`,
      agentId,
      profile,
      personName,
      model: 'provider/model',
    })
  }
  session = agentThread(session, {
    id: 'conversation:agent:resume:person-job-1:0',
    agentId: 'person-job-1',
    profile,
    personName: '程墨',
    model: 'provider/model',
  })
  session = restoreChatSessionSnapshot(serializeSessionForDiskSnapshot(session))
  const projected = session.workerThreads.map(projectConversationWorkerThreadForUi)
  assert.deepEqual(
    projected.map((thread) => thread.agentName),
    ['Atlas', '程墨', '程墨', 'Atlas', '程墨']
  )
  assert.equal(
    formatWorkerThreadAgentLabel(projected[1]!, 1, translateMessage.bind(null, 'zh-CN')),
    '程墨（model）'
  )
  assert.equal(session.workerThreads[0]?.personName, undefined)
})

void test('saved activations of the same agent keep separate script anchors and their actual task and answer', () => {
  const nextAnchor = 'conversation:script:run-1:turn-2:0'
  let session = script(createSession(), { status: 'succeeded', source: 'await agents.start()' })
  session = script(session, {
    id: nextAnchor,
    turnId: 'turn-2',
    status: 'succeeded',
    source: 'await agents.resume()',
  })
  session = agentThread(session, {
    status: 'completed',
    answer: '第一轮完成。',
    model: 'provider/model',
  })
  session = agentThread(session, {
    id: 'conversation:agent:execution-2:job-1:0',
    anchorId: nextAnchor,
    task: '核实第二轮结果\n保留完整委派内容',
    status: 'completed',
    answer: '第二轮完成。',
    model: 'provider/model',
    startedAt: 3_000,
    updatedAt: 4_000,
  })
  const restored = restoreChatSessionSnapshot(serializeSessionForDiskSnapshot(session))
  const [first, resumed] = restored.workerThreads
  assert(first && resumed)
  assert.equal(first.agentId, resumed.agentId)
  assert.equal(first.agentName, resumed.agentName)
  assert.notEqual(first.threadId, resumed.threadId)
  assert.equal(resumed.subagentType, agentBase.profile)
  assert.equal(resumed.model, 'provider/model')
  const projected = restored.workerThreads.map(projectConversationWorkerThreadForUi)
  const placement = groupWorkerThreadsByTranscriptAnchor(
    projectProductConversationMessagesForUi(restored.messages),
    projected
  )
  assert.deepEqual(placement.afterStepId.get(agentBase.anchorId!), [projected[0]])
  assert.deepEqual(placement.afterStepId.get(nextAnchor), [projected[1]])
  const view = workerThreadConversation(restored.id, projected[1]!, (key) => key)
  assert.equal(view.runtime.status, 'completed')
  assert.deepEqual(
    view.messages.map((message) => message.blocks),
    [
      [{ type: 'text', text: resumed.input }],
      [{ type: 'text', text: resumed.output, tone: 'default' }],
    ]
  )
})

void test('worker data drives the same conversation runtime status as the main pane', () => {
  const t = translateMessage.bind(null, 'zh-CN')
  const session = agentThread(createSession(), { phase: 'executing' })
  const worker = session.workerThreads[0]!
  const active = workerThreadConversation(
    session.id,
    projectConversationWorkerThreadForUi(worker),
    t
  )
  assert.equal(active.runtime.teamPhase, 'executing')
  assert.equal(active.runtime.status, 'running')
  assert.equal(active.isStreaming, true)
  assert.equal(
    getWorkerThreadSummaryText(projectConversationWorkerThreadForUi(worker), t),
    t('status.phaseExecuting')
  )
  assert.equal(active.messages.filter((message) => message.role === 'assistant').length, 0)
  const completed = workerThreadConversation(
    session.id,
    projectConversationWorkerThreadForUi({ ...worker, status: 'completed', output: '检查通过' }),
    t
  )
  assert.equal(completed.runtime.status, 'completed')
  assert.equal(completed.isStreaming, false)
  assert.equal(completed.messageRunMarkers.at(-1)?.status, 'completed')
  assert.equal(
    getWorkerThreadSummaryText(
      projectConversationWorkerThreadForUi({ ...worker, status: 'completed' }),
      t
    ),
    t('chat.workerThreadCompleted')
  )
  assert.equal(
    getWorkerThreadSummaryText(
      projectConversationWorkerThreadForUi({ ...worker, status: 'failed' }),
      t
    ),
    t('chat.workerThreadFailed')
  )
  assert.equal(
    getWorkerThreadSummaryText(
      projectConversationWorkerThreadForUi({ ...worker, status: 'aborted' }),
      t
    ),
    t('chat.workerThreadAborted')
  )
  assert.equal(
    getWorkerThreadSummaryText(
      projectConversationWorkerThreadForUi({
        ...worker,
        status: 'completed',
        messages: [
          {
            id: 'reply',
            role: 'assistant',
            timestamp: 1,
            blocks: [{ type: 'text', text: '检查通过。' }],
          },
        ],
      }),
      t
    ),
    '检查通过。'
  )
})

void test('a persisted terminal receipt repairs legacy stale running state without changing a newer run', () => {
  const session = createSession()
  session.runtime = {
    ...session.runtime,
    status: 'running',
    teamPhase: 'synthesizing',
    lastRunStartedAt: 100,
    lastRunFinishedAt: 200,
  }
  session.messageRunMarkers = [
    {
      messageId: 'run',
      status: 'completed',
      detail: null,
      turnCount: 3,
      turnKind: 'totalTurns',
      startedAt: 100,
      timestamp: 200,
    },
  ]
  const entry = createChatSessionDiskEntry(serializeSessionForDiskSnapshot(session))
  const stored = JSON.parse(entry.data)
  assert.equal(restoreSessionFromDisk(stored, entry.payloads).runtime.status, 'completed')
  stored.runtime.lastRunStartedAt = 300
  assert.equal(restoreSessionFromDisk(stored, entry.payloads).runtime.status, 'failed')
})

void test('child activity uses the main transcript projection and survives persistence without changing the parent', () => {
  const activity: ConversationAgentProjection['activity'] = [
    {
      kind: 'conversation-text',
      payload: {
        id: 'conversation:child:turn-1',
        runId: 'child',
        turnId: 'turn-1',
        phase: 'accepted',
        text: '读取并计算输入',
      },
    },
    {
      kind: 'conversation-script',
      payload: {
        ...base,
        id: 'conversation:script:child:turn-1:0',
        runId: 'child',
        status: 'succeeded',
        language: 'python',
        source: '# 计算总和\nprint(36)',
        processOutput: '{"stdout":"36"}',
      },
    },
  ]
  const session = agentThread(createSession(), {
    activity,
    status: 'completed',
    answer: '完成',
    model: 'provider/actual-model',
  })
  assert.equal(session.messages.length, 0)
  const messages = session.workerThreads[0]!.messages
  assert.deepEqual(
    messages.flatMap((message) => message.blocks.map((block) => block.type)),
    ['text', 'script-execution']
  )
  assert.deepEqual(
    agentThread(session, { activity }).workerThreads[0]!.messages.map((message) => message.blocks),
    messages.map((message) => message.blocks)
  )
  const restored = restoreChatSessionSnapshot(serializeSessionForDiskSnapshot(session))
  assert.equal(restored.workerThreads[0]!.model, 'provider/actual-model')
  const step = restored.workerThreads[0]!.messages.flatMap((message) => message.blocks).find(
    (block) => block.type === 'script-execution'
  )
  assert.equal(step?.language, 'python')
  assert.deepEqual(
    restored.workerThreads[0]!.messages.map((message) => message.blocks),
    JSON.parse(JSON.stringify(messages.map((message) => message.blocks)))
  )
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

void test('bounded long source evidence does not block a child terminal status or its final answer', () => {
  const running = agentThread(createSession())
  const completed = agentThread(running, {
    status: 'completed',
    answer: '原始来源核验完成',
    activity: [
      {
        kind: 'conversation-script',
        payload: {
          ...base,
          runId: 'child',
          status: 'succeeded',
          processOutput: 'p'.repeat(6_000),
          processOutputTruncated: true,
          calls: [
            {
              ...call,
              input: 'i'.repeat(2_000),
              output: 'o'.repeat(6_000),
              inputTruncated: true,
              outputTruncated: true,
            },
          ],
        },
      },
    ],
  })
  assert.equal(completed.workerThreads[0]!.status, 'completed')
  assert.equal(completed.workerThreads[0]!.output, '原始来源核验完成')
  const block = completed.workerThreads[0]!.messages[0]!.blocks[0]!
  assert.equal(block.type, 'script-execution')
  if (block.type !== 'script-execution') throw new Error('missing child evidence')
  assert.equal(block.calls[0]!.outputTruncated, true)
  assert.equal(block.processOutputTruncated, true)
})

void test('worker threads survive a save and restore; an interrupted restore aborts the running ones', () => {
  const session = agentThread(agentThread(createSession()), {
    id: 'conversation:agent:execution-1:job-2:0',
    status: 'failed',
    error: '配置不存在',
  })
  const saved = serializeSessionForDiskSnapshot(session)
  assert.equal(restoreChatSessionSnapshot(saved).workerThreads[0]?.anchorId, agentBase.anchorId)
  const restored = restoreChatSessionSnapshot(
    serializeSessionForDiskSnapshot({ ...session, isStreaming: true })
  )
  assert.deepEqual(
    restored.workerThreads.map((thread) => thread.status),
    ['aborted', 'failed']
  )
})

void test('interrupted worker history discards previews and settles its execution cards', () => {
  const session = agentThread(createSession(), {
    activity: [
      {
        kind: 'conversation-text',
        payload: {
          id: 'conversation:child:turn-1',
          runId: 'child',
          turnId: 'turn-1',
          phase: 'preview',
          text: 'unfinished',
        },
      },
      { kind: 'conversation-script', payload: { ...base, runId: 'child', status: 'running' } },
    ],
  })
  const restored = restoreChatSessionSnapshot(
    serializeSessionForDiskSnapshot({ ...session, isStreaming: true })
  )
  const blocks = restored.workerThreads[0]!.messages.flatMap((message) => message.blocks)
  assert(!blocks.some((block) => block.type === 'text' && block.preview))
  assert(blocks.some((block) => block.type === 'script-execution' && block.status === 'cancelled'))
})

void test('restoring an ended parent settles stale workers without changing completed results', () => {
  let session = agentThread(createSession(), {
    activity: [
      { kind: 'conversation-script', payload: { ...base, runId: 'child', status: 'running' } },
    ],
  })
  session = agentThread(session, {
    id: 'conversation:agent:execution-1:waiting-child:0',
    status: 'awaiting_input',
  })
  session = agentThread(session, {
    id: 'conversation:agent:execution-1:completed-child:0',
    status: 'completed',
    answer: 'Verified result',
  })
  for (const status of ['idle', 'completed', 'failed', 'aborted'] as const) {
    const restored = restoreChatSessionSnapshot(
      serializeSessionForDiskSnapshot({ ...session, runtime: { ...session.runtime, status } })
    )
    assert.deepEqual(
      restored.workerThreads.map((thread) => thread.status),
      ['aborted', 'aborted', 'completed']
    )
    assert.equal(restored.workerThreads[2]?.output, 'Verified result')
    const blocks = restored.workerThreads[0]!.messages.flatMap((message) => message.blocks)
    assert(
      blocks.some((block) => block.type === 'script-execution' && block.status === 'cancelled')
    )
  }
  for (const status of ['awaiting-input', 'awaiting-confirmation'] as const) {
    const restored = restoreChatSessionSnapshot(
      serializeSessionForDiskSnapshot({ ...session, runtime: { ...session.runtime, status } })
    )
    assert.deepEqual(
      restored.workerThreads.map((thread) => thread.status),
      ['running', 'awaiting_input', 'completed']
    )
  }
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
