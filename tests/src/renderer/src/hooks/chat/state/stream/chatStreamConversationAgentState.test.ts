import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  ConversationAgentNotice,
  type ConversationAgentProjection,
} from '@shared/conversation/ConversationAgent'
import { getWorkerThreadSummaryText } from '@/components/chat/conversation/worker-threads/workerThreadPresentation.pure'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'

type Session = ReturnType<typeof createSession>

function activity(runId: string): NonNullable<ConversationAgentProjection['activity']> {
  return [
    {
      kind: 'conversation-text',
      payload: {
        id: `conversation:${runId}:turn-1`,
        runId,
        turnId: 'turn-1',
        phase: 'accepted',
        text: `Result of ${runId}`,
      },
    },
  ]
}

function agent(session: Session, changes: Partial<ConversationAgentProjection> = {}): Session {
  return applyNoticeToSession(session, {
    type: 'notice',
    kind: ConversationAgentNotice,
    payload: {
      id: 'conversation:agent:dispatch-1:job-1:0',
      agentId: 'job-1',
      anchorId: null,
      task: '竞品证据与标准底表\n核实官方规格',
      profile: 'worker',
      model: 'gpt-5.6-sol',
      status: 'aborted',
      answer: '',
      error: null,
      startedAt: 1_000,
      updatedAt: 2_000,
      activity: activity('run-1'),
      ...changes,
    } satisfies ConversationAgentProjection,
  })
}

const resumed = {
  id: 'conversation:agent:dispatch-2:job-1:0',
  task: '环境已恢复。继续原调研，复用已存原文。',
  status: 'running',
  startedAt: 3_000,
  updatedAt: 4_000,
  activity: [...activity('run-1'), ...activity('run-2')],
} satisfies Partial<ConversationAgentProjection>

void test('cold summary-only recovery keeps original activity times and never advertises an old completion', () => {
  const initial = agent(createSession(), { status: 'completed' })
  const cold = {
    ...initial,
    workerThreads: initial.workerThreads.map((thread) => ({ ...thread, messages: [] })),
  }
  const old = activity('run-1').map((event) => ({ ...event, timestamp: 1000 }))
  const pending = agent(cold, { ...resumed, activity: old }).workerThreads[1]!
  assert.equal(pending.messages[0]!.timestamp, 1000)
  assert.notEqual(
    getWorkerThreadSummaryText(pending, (key) => key),
    'Result of run-1'
  )
  const next = agent(cold, {
    ...resumed,
    activity: [...old, ...activity('run-2').map((event) => ({ ...event, timestamp: 3200 }))],
  }).workerThreads[1]!
  assert.deepEqual(
    next.messages.map((message) => message.timestamp),
    [1000, 3200]
  )
  assert.equal(
    getWorkerThreadSummaryText(next, (key) => key),
    'Result of run-2'
  )
})

void test('a new turn in the same run gets a current segment while historical turns stay intact', () => {
  const old = activity('run-1').map((event) => ({ ...event, timestamp: 1000 }))
  const current = {
    kind: 'conversation-text' as const,
    timestamp: 3200,
    payload: {
      id: 'conversation:run-1:turn-2',
      runId: 'run-1',
      turnId: 'turn-2',
      phase: 'accepted' as const,
      text: '本次已检查。',
    },
  }
  const session = agent(createSession(), { ...resumed, activity: [...old, current] })
  const thread = session.workerThreads[0]!
  assert.deepEqual(
    thread.messages.map((message) => message.timestamp),
    [1000, 3200]
  )
  assert.equal(new Set(thread.messages.map((message) => message.id)).size, 2)
  assert.equal(
    getWorkerThreadSummaryText(thread, (key) => key),
    '本次已检查。'
  )
  assert.deepEqual(
    agent(session, { ...resumed, activity: [...old, current] }).workerThreads[0]!.messages,
    thread.messages
  )
})

void test('unknown persisted activity times do not become current, and invalid times are rejected', () => {
  const base = createSession()
  const pending = agent(base, {
    ...resumed,
    activity: activity('run-old').map((event) => ({ ...event, timestamp: 0 })),
  }).workerThreads[0]!
  assert.equal(pending.messages[0]!.timestamp, 0)
  assert.notEqual(
    getWorkerThreadSummaryText(pending, (key) => key),
    'Result of run-old'
  )
  assert.equal(
    agent(base, {
      ...resumed,
      activity: activity('run-old').map((event) => ({ ...event, timestamp: NaN })),
    }),
    base
  )
})

void test('resuming an interrupted child preserves its task title and old run time', () => {
  const original = agent(createSession())
  const session = agent(original, resumed)
  const thread = session.workerThreads[1]!
  assert.equal(thread.title, '竞品证据与标准底表')
  assert.equal(thread.input, resumed.task)
  assert.equal(thread.agentName, original.workerThreads[0]!.agentName)
  assert.deepEqual(
    thread.messages.map((message) => [message.id, message.timestamp]),
    [
      ['conversation:run:run-1', 1_000],
      ['conversation:run:run-2', 3_000],
    ]
  )
  assert.equal(original.workerThreads[0]!.messages[0]!.timestamp, 1_000)
  const replay = agent(session, { ...resumed, status: 'completed', updatedAt: 5_000 })
  assert.deepEqual(replay.workerThreads[1]!.messages, thread.messages)
  assert.equal(replay.workerThreads[1]!.title, thread.title)
})

void test('late history repairs the continuation title and replayed timestamp', () => {
  const initial = agent(createSession())
  const pending = agent(initial, { ...resumed, activity: [] })
  assert.equal(pending.workerThreads[1]!.title, resumed.task)
  const completed = agent(pending, resumed)
  assert.equal(completed.workerThreads[1]!.title, '竞品证据与标准底表')
  assert.equal(completed.workerThreads[1]!.messages[0]!.timestamp, 1_000)
})

void test('replaying legacy continuation data repairs the old timestamp from its original activation', () => {
  const initial = agent(createSession())
  const continued = agent(initial, resumed)
  const legacy: Session = {
    ...continued,
    workerThreads: continued.workerThreads.map((thread, index) =>
      index === 1
        ? {
            ...thread,
            title: resumed.task,
            messages: thread.messages.map((message) => ({ ...message, timestamp: 3_000 })),
          }
        : thread
    ),
  }
  const repaired = agent(legacy, resumed)
  assert.equal(repaired.workerThreads[1]!.title, '竞品证据与标准底表')
  assert.deepEqual(
    repaired.workerThreads[1]!.messages.map((message) => message.timestamp),
    [1_000, 3_000]
  )
})

void test('a completed child reused for a new objective receives the new title', () => {
  const initial = agent(createSession(), { status: 'completed' })
  const next = agent(initial, { ...resumed, task: '新品定价方案\n制定新目标的价格区间' })
  assert.equal(next.workerThreads[1]!.title, '新品定价方案')
  assert.equal(next.workerThreads[1]!.messages[0]!.timestamp, 1_000)
  assert.equal(next.workerThreads[1]!.messages[1]!.timestamp, 3_000)
})

void test('without shared run history an interrupted child is not assumed to resume its task', () => {
  const initial = agent(createSession())
  const next = agent(initial, { ...resumed, activity: activity('run-2'), task: '独立新目标' })
  assert.equal(next.workerThreads[1]!.title, '独立新目标')
})

void test('a different child cannot inherit another agent title or timestamps', () => {
  const initial = agent(createSession())
  const next = agent(initial, { ...resumed, agentId: 'job-2', task: '另一个任务' })
  assert.equal(next.workerThreads[1]!.title, '另一个任务')
  assert.deepEqual(
    next.workerThreads[1]!.messages.map((message) => message.timestamp),
    [3_000, 3_000]
  )
})

void test('a new objective after an intervening completed activation does not inherit the oldest title', () => {
  const initial = agent(createSession())
  const completed = agent(initial, { ...resumed, status: 'completed' })
  const next = agent(completed, {
    ...resumed,
    id: 'conversation:agent:dispatch-3:job-1:0',
    startedAt: 6_000,
    updatedAt: 7_000,
    task: '新的报告目标',
    activity: [...resumed.activity, ...activity('run-3')],
  })
  assert.equal(next.workerThreads[2]!.title, '新的报告目标')
  assert.deepEqual(
    next.workerThreads[2]!.messages.map((message) => message.timestamp),
    [1_000, 3_000, 6_000]
  )
})
