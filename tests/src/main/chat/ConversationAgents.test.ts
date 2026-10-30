import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ActAgentSummary, ActTracePage, ActTurnTrace } from '@velaros-ai/velaros/contracts'

import type { ConversationAgentProjection } from '@shared/conversation/ConversationAgent'
import { ConversationAgentBoard } from '@main/application/runtime/ConversationAgents'

const Execution = '11111111-1111-4111-8111-111111111111'

function agent(changes: Partial<ActAgentSummary> = {}): ActAgentSummary {
  return {
    id: 'job-1',
    sessionId: 'agent:s:job-1',
    executionId: Execution,
    profile: 'worker',
    task: '数一数根目录的文件',
    status: 'running',
    error: null,
    answer: '',
    answerTruncated: false,
    durationMs: null,
    ...changes,
  }
}

function trace(agents: ActAgentSummary[], turnId = 'turn-1'): ActTurnTrace {
  return {
    sessionId: 's',
    turnId,
    runId: 'run-1',
    turn: 0,
    repair: 0,
    timing: { observationMs: null, contextMs: null, modelMs: null, firstTextMs: null },
    modelAccounting: {
      status: 'unknown',
      outcome: null,
      finishReason: null,
      error: null,
      usage: {
        coverage: 'unknown',
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
      },
    },
    verification: {
      attempts: [],
      cost: { coverage: 'unknown', charges: [], totals: [], conflictingChargeIds: [] },
    },
    request: {
      ref: { sessionId: 's', id: 'r0' },
      sequence: 0,
      title: 'model-request',
      chars: 2,
      body: '{}',
      truncated: false,
      sources: [],
    },
    requestSummary: null,
    response: null,
    decision: null,
    records: [],
    executions: [],
    observation: { registration: null, run: null },
    agents,
    invocations: [],
    nextTurnId: null,
    snapshotVersion: 1,
    gaps: [],
  }
}

function board() {
  const emitted: ConversationAgentProjection[] = []
  return { emitted, board: new ConversationAgentBoard((payload) => emitted.push(payload)) }
}

const anchorOf = (executionId: string) => `card-for-${executionId}`

void test('resuming a child preserves agent identity across execution cards', () => {
  const { emitted, board: target } = board()
  target.trace(trace([agent()]), anchorOf)
  target.trace(trace([agent({ executionId: 'later-execution', task: '继续复核' })]), anchorOf)
  assert.notEqual(emitted[0]?.id, emitted[1]?.id)
  assert.equal(emitted[0]?.agentId, 'job-1')
  assert.equal(emitted[1]?.agentId, 'job-1')
})

void test('a child retains the model bound to its execution', () => {
  const emitted: ConversationAgentProjection[] = []
  let model = 'provider/actual-model'
  const target = new ConversationAgentBoard(
    (payload) => emitted.push(payload),
    () => model
  )
  target.trace(trace([agent()]), anchorOf)
  model = 'provider/later-selection'
  target.trace(trace([agent({ status: 'completed' })]), anchorOf)
  assert.deepEqual(
    emitted.map((item) => item.model),
    ['provider/actual-model', 'provider/actual-model']
  )
})

void test('each start or resume is one thread that walks from running to its outcome; unchanged reads emit nothing', () => {
  const { emitted, board: target } = board()
  target.trace(trace([agent()]), anchorOf)
  target.trace(trace([agent()]), anchorOf)
  target.trace(trace([agent({ status: 'completed', answer: '根目录下有 3 个文件。' })]), anchorOf)
  assert.deepEqual(
    emitted.map((item) => [item.id, item.status]),
    [
      [`conversation:agent:${Execution}:job-1:0`, 'running'],
      [`conversation:agent:${Execution}:job-1:0`, 'completed'],
    ]
  )
  assert.equal(emitted[1]?.answer, '根目录下有 3 个文件。')
  assert.equal(emitted[1]?.task, '数一数根目录的文件')
  assert.equal(emitted[1]?.profile, 'worker')
  // 挂在派发它的那张脚本卡后面；开始时刻不随更新变
  assert.equal(emitted[1]?.anchorId, `card-for-${Execution}`)
  assert.equal(emitted[1]?.startedAt, emitted[0]?.startedAt)
  assert.ok(emitted[1]!.updatedAt >= emitted[0]!.updatedAt)
})

void test('statuses fold into what the sub-agent card knows: a question waits for input, interruption aborts', () => {
  const { emitted, board: target } = board()
  const statuses: Array<ActAgentSummary['status']> = [
    'waiting',
    'failed',
    'cancelled',
    'interrupted',
  ]
  target.trace(
    trace(statuses.map((status, index) => agent({ id: `job-${index}`, status }))),
    anchorOf
  )
  assert.deepEqual(
    emitted.map((item) => item.status),
    ['awaiting_input', 'failed', 'aborted', 'aborted']
  )
})

void test('the same job started and resumed in one execution gets two threads; an execution without a card anchors nowhere', () => {
  const { emitted, board: target } = board()
  target.trace(
    trace([
      agent({ status: 'completed', answer: '第一段' }),
      agent({ task: '再看一遍', answer: '' }),
    ]),
    () => null
  )
  assert.deepEqual(
    emitted.map((item) => [item.id, item.task, item.anchorId]),
    [
      [`conversation:agent:${Execution}:job-1:0`, '数一数根目录的文件', null],
      [`conversation:agent:${Execution}:job-1:1`, '再看一遍', null],
    ]
  )
})

void test('turns owning running threads stay due for re-reading until their sub-tasks settle', () => {
  const { board: target } = board()
  target.trace(trace([agent()], 'turn-1'), anchorOf)
  target.trace(
    trace([agent({ id: 'job-2', executionId: 'other', status: 'waiting' })], 'turn-2'),
    anchorOf
  )
  target.trace(
    trace([agent({ id: 'job-3', executionId: 'third', status: 'completed' })], 'turn-3'),
    anchorOf
  )
  assert.deepEqual(target.pendingTurns(), ['turn-1', 'turn-2'])
  target.trace(trace([agent({ status: 'completed' })], 'turn-1'), anchorOf)
  assert.deepEqual(target.pendingTurns(), ['turn-2'])
})

void test('a bounded trace cannot erase already delivered child input and answer', () => {
  const { emitted, board: target } = board()
  target.trace(
    trace([agent({ task: '读取输入并核算', answer: '核算通过', status: 'completed' })]),
    anchorOf
  )
  target.trace(trace([agent({ task: '', answer: '', status: 'completed' })]), anchorOf)
  assert.equal(emitted.at(-1)?.task, '读取输入并核算')
  assert.equal(emitted.at(-1)?.answer, '核算通过')
})

void test('threads still running when the run ends are settled as aborted', () => {
  const { emitted, board: target } = board()
  target.trace(trace([agent(), agent({ id: 'job-2', status: 'completed' })]), anchorOf)
  target.settle()
  assert.deepEqual(
    emitted.slice(2).map((item) => [item.id, item.status]),
    [[`conversation:agent:${Execution}:job-1:0`, 'aborted']]
  )
  assert.equal(target.pendingTurns().length, 0)
})

void test('child live events precede completion and retract cancelled previews', () => {
  const { emitted, board: target } = board()
  const job = {
    id: 'job-1',
    sessionId: 'agent:s:job-1',
    parentSessionId: 's',
    profile: 'worker',
    status: 'running' as const,
  }
  target.trace(trace([agent()]), anchorOf)
  target.live(job, { type: 'turn', runId: 'child-run', turnId: 'child-turn' })
  target.live(job, { type: 'reasoning', runId: 'child-run', text: 'Reading the input.' })
  target.live(job, { type: 'text', runId: 'child-run', text: 'Partial result' })
  assert.equal(emitted.at(-1)?.phase, 'synthesizing')
  target.live(job, { type: 'state', runId: 'child-run', status: 'executing' })
  assert.equal(emitted.at(-1)?.phase, 'executing')
  target.live(job, {
    type: 'program',
    runId: 'child-run',
    index: 0,
    kind: 'execute',
    phase: 'start',
    text: '',
  })
  assert.equal(emitted.at(-1)?.status, 'running')
  assert.deepEqual(
    emitted.at(-1)?.activity?.map((item) => item.kind),
    ['conversation-thinking', 'conversation-text', 'conversation-script']
  )
  target.settle()
  const activity = emitted.at(-1)!.activity!
  assert.equal(emitted.at(-1)?.status, 'aborted')
  assert(
    activity.some(
      (item) => item.kind === 'conversation-script' && item.payload.status === 'cancelled'
    )
  )
  assert(
    activity.some((item) => item.kind === 'conversation-text' && item.payload.phase === 'rejected')
  )
  assert(
    !activity.some((item) => item.kind === 'conversation-text' && item.payload.phase === 'preview')
  )
})

void test('child queued scripts keep their earlier turn in the refresh cursor until terminal', async () => {
  const { emitted, board: target } = board()
  target.trace(trace([agent()]), anchorOf)
  const first = trace([], 'child-turn-1')
  const later = trace([], 'child-turn-2')
  const queued: ActTurnTrace = {
    ...first,
    request: { ...first.request, sequence: 10 },
    executions: [
      {
        executionId: 'queued-execution',
        position: 0,
        status: 'queued',
        failure: null,
        durationMs: null,
        source: '// 等待槽',
        sourceTruncated: false,
      },
    ],
  }
  const page: ActTracePage = {
    rootSessionId: 's',
    sessionId: 'agent:s:job-1',
    branches: [],
    turns: [queued, { ...later, request: { ...later.request, sequence: 20 } }],
    sessionActivity: {
      scope: 'session',
      sessionId: 'agent:s:job-1',
      entries: [],
      nextAfter: null,
      snapshotVersion: 1,
    },
    accounting: {
      modelRequests: { known: 0, unknown: 2, inflight: 0 },
      verificationScope: 'session',
      verificationCost: { coverage: 'unknown', charges: [], totals: [], conflictingChargeIds: [] },
    },
    nextAfter: null,
    snapshotVersion: 1,
  }
  await target.refresh(async () => page)
  await target.refresh(async (query) => {
    assert.equal(query?.after, 9)
    return {
      ...page,
      turns: [
        {
          ...queued,
          executions: [{ ...queued.executions[0]!, status: 'succeeded', durationMs: 2 }],
        },
        page.turns[1]!,
      ],
    }
  })
  await target.refresh(async (query) => {
    assert.equal(query?.after, 19)
    return { ...page, turns: [] }
  })
  assert.match(JSON.stringify(emitted.at(-1)?.activity), /succeeded/u)
})

void test('long web results remain bounded when the child transitions from running to completed', async () => {
  const { emitted, board: target } = board()
  target.trace(trace([agent()]), anchorOf)
  const child: ActTurnTrace = {
    ...trace([], 'child-turn'),
    executions: [
      {
        executionId: Execution,
        position: 0,
        status: 'succeeded',
        failure: null,
        durationMs: 20,
        source: '// 读取原始来源',
        sourceTruncated: false,
        processOutput: '正文'.repeat(7_000),
        processOutputTruncated: false,
      },
    ],
    invocations: [
      {
        id: 'web-read',
        executionId: Execution,
        chars: 0,
        body: '',
        truncated: false,
        summary: {
          moduleId: 'velaros:web',
          operation: 'read',
          status: 'succeeded',
          effect: 'none',
          input: '{}',
          output: 'o'.repeat(18_549),
          inputTruncated: false,
          outputTruncated: false,
        },
      },
    ],
  }
  const page: ActTracePage = {
    rootSessionId: 's',
    sessionId: 'agent:s:job-1',
    branches: [],
    turns: [child],
    sessionActivity: {
      scope: 'session',
      sessionId: 'agent:s:job-1',
      entries: [],
      nextAfter: null,
      snapshotVersion: 1,
    },
    accounting: {
      modelRequests: { known: 0, unknown: 1, inflight: 0 },
      verificationScope: 'session',
      verificationCost: child.verification.cost,
    },
    nextAfter: null,
    snapshotVersion: 1,
  }
  await target.refresh(async () => page)
  target.trace(trace([agent({ status: 'completed', answer: '已核验来源' })]), anchorOf)
  await target.refresh(async () => page)
  const last = emitted.at(-1)!
  assert.equal(last.status, 'completed')
  assert.equal(last.answer, '已核验来源')
  const script = last.activity!.find((item) => item.kind === 'conversation-script')!
  assert.equal(script.payload.calls[0]!.output.length, 6_000)
  assert.equal(script.payload.processOutput?.length, 6_000)
  assert.equal(script.payload.calls[0]!.outputTruncated, true)
  assert.equal(script.payload.processOutputTruncated, true)
  assert.equal(child.invocations[0]!.summary.output.length, 18_549)
})
