import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  ConversationAgentNotice,
  type ConversationAgentProjection,
} from '@shared/conversation/ConversationAgent'
import { getWorkerThreadSummaryText } from '@/components/chat/conversation/worker-threads/workerThreadPresentation.pure'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'
import {
  projectConversationWorkerThreadForUi,
  projectProductConversationMessageForUi,
} from '@/runtime/conversation/projectProductConversationForUi'

type Session = ReturnType<typeof createSession>

function activity(runId: string): ConversationAgentProjection['activity'] {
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
      phase: 'requesting-model',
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

void test('IPC状态更新复用全部消息，追加修正删除重排只替换受影响run', () => {
  const events = Array.from({ length: 1000 }, (_, i) => ({
    kind: 'conversation-text' as const,
    timestamp: 1000 + i,
    payload: {
      id: `conversation:r${i}:t${i}`,
      runId: `r${i}`,
      turnId: `t${i}`,
      phase: 'accepted' as const,
      text: 'x'.repeat(200),
    },
  }))
  const changes = { id: 'conversation:agent:bench', activity: events }
  let session = agent(createSession(), changes)
  let messages = session.workerThreads[0]!.messages
  assert.equal(messages.length, 1000)
  session = agent(
    session,
    structuredClone({ ...changes, updatedAt: 5000, status: 'running' as const })
  )
  assert.equal(session.workerThreads[0]!.messages, messages)
  const appended = [
    ...events,
    {
      ...events[0]!,
      payload: { ...events[0]!.payload, runId: 'extra', id: 'conversation:extra:t1' },
    },
  ]
  session = agent(session, { ...changes, activity: structuredClone(appended) })
  assert.equal(session.workerThreads[0]!.messages.length, 1001)
  assert.ok(messages.every((message, i) => message === session.workerThreads[0]!.messages[i]))
  const corrected = structuredClone(appended)
  corrected[500]!.payload.text = 'corrected'
  messages = session.workerThreads[0]!.messages
  session = agent(session, { ...changes, activity: corrected })
  assert.equal(
    session.workerThreads[0]!.messages.filter((message, i) => message === messages[i]).length,
    1000
  )
  const reordered = corrected.slice(1).reverse()
  messages = session.workerThreads[0]!.messages
  session = agent(session, { ...changes, activity: reordered })
  assert.equal(session.workerThreads[0]!.messages.length, 1000)
  assert.ok(session.workerThreads[0]!.messages.every((message) => messages.includes(message)))
  const cold = agent({ ...session, workerThreads: [] }, { ...changes, activity: reordered })
  assert.deepEqual(session.workerThreads[0]!.messages, cold.workerThreads[0]!.messages)
})

void test('父输入applied修正与同run多turn缓存结果等价冷恢复', () => {
  const initial = activity('one')[0]!
  assert.equal(initial.kind, 'conversation-text')
  if (initial.kind !== 'conversation-text') throw new Error('文本测试夹具类型错误')
  const before = { ...initial, timestamp: 1100 }
  const send = {
    kind: 'conversation-text' as const,
    timestamp: 1200,
    payload: {
      id: 'conversation:communication:send:child:ref',
      runId: 'one',
      turnId: 'turn-1',
      phase: 'accepted' as const,
      text: 'guide',
      parentInput: {},
    },
  }
  const after = {
    ...before,
    timestamp: 1300,
    payload: { ...before.payload, id: 'conversation:one:turn-2', turnId: 'turn-2', text: 'after' },
  }
  const first = agent(createSession(), { activity: [before, send, after] })
  const events = [
    before,
    { ...send, payload: { ...send.payload, parentInput: { appliedTurnId: 'turn-2' } } },
    after,
  ]
  const changed = agent(first, { activity: structuredClone(events) })
  const cold = agent({ ...first, workerThreads: [] }, { activity: events })
  assert.deepEqual(changed.workerThreads[0]!.messages, cold.workerThreads[0]!.messages)
  assert.deepEqual(
    changed.workerThreads[0]!.messages.map((message) => message.role),
    ['assistant', 'user', 'assistant']
  )
  assert.equal(
    agent(changed, { activity: structuredClone(events), updatedAt: 9000 }).workerThreads[0]!
      .messages,
    changed.workerThreads[0]!.messages
  )
})

void test('同run追加回合和原对象修正不能复用陈旧缓存', () => {
  const first = activity('one')[0]!
  if (first.kind !== 'conversation-text') throw new Error('文本测试夹具类型错误')
  const events = [{ ...first, timestamp: 1100 }]
  let session = agent(createSession(), { activity: events })
  events.push({
    ...first,
    timestamp: 1200,
    payload: { ...first.payload, id: 'conversation:one:turn-2', turnId: 'turn-2', text: 'second' },
  })
  session = agent(session, { activity: events })
  assert.deepEqual(
    session.workerThreads[0]!.messages,
    agent({ ...session, workerThreads: [] }, { activity: events }).workerThreads[0]!.messages
  )
  events[0]!.payload.text = 'changed in place'
  session = agent(session, { activity: events })
  assert.deepEqual(
    session.workerThreads[0]!.messages,
    agent({ ...session, workerThreads: [] }, { activity: events }).workerThreads[0]!.messages
  )
  assert.ok(JSON.stringify(session.workerThreads[0]!.messages).includes('changed in place'))
})

void test('交错run与历史删除后的激活分段不复用旧位置', () => {
  const a = activity('a')[0]!
  if (a.kind !== 'conversation-text') throw new Error('文本测试夹具类型错误')
  const events = [
    { ...a, timestamp: 900 },
    { ...activity('b')[0]!, timestamp: 1100 },
    {
      ...a,
      timestamp: 1200,
      payload: { ...a.payload, id: 'conversation:a:turn-2', turnId: 'turn-2', text: 'new turn' },
    },
  ]
  let session = agent(createSession(), { activity: events })
  for (const next of [events.slice(1), [...events].reverse(), events]) {
    session = agent(session, { activity: structuredClone(next) })
    const cold = agent({ ...session, workerThreads: [] }, { activity: next })
    assert.deepEqual(session.workerThreads[0]!.messages, cold.workerThreads[0]!.messages)
  }
})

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
    getWorkerThreadSummaryText(projectConversationWorkerThreadForUi(pending), (key) => key),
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
    getWorkerThreadSummaryText(projectConversationWorkerThreadForUi(next), (key) => key),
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
    getWorkerThreadSummaryText(projectConversationWorkerThreadForUi(thread), (key) => key),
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
    getWorkerThreadSummaryText(projectConversationWorkerThreadForUi(pending), (key) => key),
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

void test('explicit titles label each activation independently of the task text and prior run', () => {
  const initial = agent(createSession(), { title: '启动调研' })
  const continued = agent(initial, { ...resumed, title: '核对资料' })
  assert.deepEqual(
    continued.workerThreads.map((thread) => thread.title),
    ['启动调研', '核对资料']
  )
  assert.equal(continued.workerThreads[1]!.input, resumed.task)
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

void test('父子问答独立成消息且重放不重复', () => {
  const events = ['conversation:communication:q1', 'conversation:communication:reply:q1'].map(
    (id, index) => ({
      kind: 'conversation-text' as const,
      timestamp: 1200 + index,
      payload: {
        id,
        runId: 'run-1',
        turnId: 'turn-1',
        phase: 'accepted' as const,
        text: index ? '父回复' : '子提问',
      },
    })
  )
  const first = agent(createSession(), { activity: [...activity('run-1'), ...events] })
  const messages = first.workerThreads[0]!.messages
  assert.equal(messages.length, 2)
  assert.equal(messages[1]!.role, 'user')
  assert.deepEqual(messages[1]!.blocks, [{ type: 'text', text: '父回复' }])
  assert.equal(messages[1]!.peerOrigin!.sessionId, first.id)
  assert.equal(messages[1]!.peerOrigin!.relation, 'parent')
  assert.deepEqual(projectProductConversationMessageForUi(messages[1]!).peerOrigin, {
    relation: 'parent',
    sessionId: first.id,
    title: first.title,
  })
  assert.deepEqual(
    agent(first, { activity: [...activity('run-1'), ...events] }).workerThreads[0]!.messages,
    messages
  )
})

void test('Team 父子通信保留规范父会话归属，UI不消费产品组织字段', () => {
  const parent = createSession({
    id: 'team-parent',
    folderId: null,
    personId: 'e9212aa1-3122-4413-b75e-3cc7ca6adaad',
  })
  const session = agent(parent, {
    activity: [
      {
        kind: 'conversation-text',
        timestamp: 1200,
        payload: {
          id: 'conversation:communication:reply:team-q',
          runId: 'run-1',
          turnId: 'turn-1',
          phase: 'accepted',
          text: 'Parent response',
        },
      },
    ],
  })
  const message = session.workerThreads[0]!.messages[0]!
  assert.equal(message.peerOrigin!.sessionId, parent.id)
  assert.deepEqual(projectProductConversationMessageForUi(message).peerOrigin, {
    relation: 'parent',
    sessionId: parent.id,
    title: parent.title,
  })
})

void test('同伴显示去掉附注但不改变模型原文及普通用户消息', () => {
  const footers = [
    '（这条任务来自另一个会话，不是用户本人。它正在等待本轮结果；请清楚说明工作结果。）',
    '（这条消息来自另一个会话，不是用户本人。需要回复时使用 velaros:sessions 的 tell。）',
    '（这是同一个对话里的另一个会话交来的活，不是用户本人说的。它在等你这一轮的回答：你这一轮说的话会原样交回给它，做完把结果说清楚。）',
    '（这条消息来自同一个对话里的另一个会话，不是用户本人。要回话用 velaros:sessions 的 tell 回给它。）',
  ]
  const displayText = '[会话消息 · 来自 同伴（peer）]\n\n回复正文'
  for (const [index, footer] of footers.entries()) {
    const text = `${displayText}\n\n${footer}`
    const message = {
      id: `peer-${index}`,
      role: 'user' as const,
      timestamp: 1,
      blocks: [{ type: 'text' as const, text }],
      peerOrigin: { sessionId: 'peer', title: '同伴' },
    }
    const shown = projectProductConversationMessageForUi(message)
    assert.deepEqual(shown.blocks, [{ type: 'text', text: displayText }])
    assert.equal(message.blocks[0]!.text, text)
    assert.deepEqual(
      projectProductConversationMessageForUi({ ...message, peerOrigin: undefined }).blocks,
      message.blocks
    )
  }
})

void test('新会话工厂保留显式模型及执行模式', () => {
  const session = createSession({
    selectedModel: 'inherited-model',
    goalMode: true,
    planMode: true,
  })
  assert.equal(session.selectedModel, 'inherited-model')
  assert.equal(session.goalMode, true)
  assert.equal(session.planMode, true)
  assert.equal(createSession({ goalMode: true }).goalMode, true)
})

void test('父消息切开后续回合且重复快照保持位置', () => {
  const before = activity('run-1').map((event) => ({ ...event, timestamp: 1100 }))
  const reply = {
    kind: 'conversation-text' as const,
    timestamp: 1200,
    payload: {
      id: 'conversation:communication:reply:q1',
      runId: 'run-1',
      turnId: 'turn-1',
      phase: 'accepted' as const,
      text: '父回复',
    },
  }
  const after = {
    kind: 'conversation-text' as const,
    timestamp: 1300,
    payload: {
      runId: 'run-1',
      phase: 'accepted' as const,
      id: 'conversation:run-1:turn-2',
      turnId: 'turn-2',
      text: '收到后继续',
    },
  }
  const events = [...before, reply, after]
  const first = agent(createSession(), { activity: events })
  const messages = first.workerThreads[0]!.messages
  assert.deepEqual(
    messages.map((m) => (m.blocks[0]?.type === 'text' ? m.blocks[0].text : '')),
    ['Result of run-1', '父回复', '收到后继续']
  )
  assert.equal(messages[1]!.guidanceStatus, 'applied')
  assert.deepEqual(agent(first, { activity: events }).workerThreads[0]!.messages, messages)
})

void test('父send只按input-applied切开后续输出，不把未纳入冒充已处理', () => {
  const before = activity('run-1')
  const send = {
    kind: 'conversation-text' as const,
    timestamp: 1200,
    payload: {
      id: 'conversation:communication:send:child:ref-1',
      runId: 'run-1',
      turnId: 'turn-1',
      phase: 'accepted' as const,
      text: '父发送',
      parentInput: {},
    },
  }
  const after = {
    kind: 'conversation-text' as const,
    timestamp: 1300,
    payload: {
      id: 'conversation:run-1:turn-2',
      runId: 'run-1',
      turnId: 'turn-2',
      phase: 'accepted' as const,
      text: '继续输出',
    },
  }
  const pending = agent(createSession(), { activity: [...before, send, after] }).workerThreads[0]!
    .messages
  assert.equal(pending.at(-1)!.guidanceStatus, 'sent')
  const applied = {
    ...send,
    payload: { ...send.payload, parentInput: { appliedTurnId: 'turn-2' } },
  }
  const received = agent(createSession(), { activity: [...before, applied, after] })
    .workerThreads[0]!.messages
  assert.deepEqual(
    received.map((message) => message.role),
    ['assistant', 'user', 'assistant']
  )
  assert.equal(received[1]!.guidanceStatus, 'applied')
  assert.equal(received[1]!.peerOrigin?.relation, 'parent')
})
