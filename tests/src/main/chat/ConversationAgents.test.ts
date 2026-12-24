import { isConversationTextProjection } from '@velaros-ai/host-runtime/ConversationGuards'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ActAgentSummary, ActTracePage, ActTurnTrace } from '@velaros-ai/velaros/contracts'

import type { ConversationAgentProjection } from '@velaros-ai/host-runtime/ConversationContracts'
import { ConversationAgentBoard } from '@velaros-ai/host-runtime/ConversationAgents'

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

function childTurn(index: number): ActTurnTrace {
  const turn = trace([], `child-turn-${index}`)
  const body = JSON.stringify({ type: 'accepted', text: `第 ${index} 段已保存正文` })
  return {
    ...turn,
    request: { ...turn.request, sequence: index + 1 },
    records: [
      {
        ref: { sessionId: 'agent:s:job-1', id: `record-${index}` },
        sequence: index + 1,
        title: 'act:event',
        chars: body.length,
        body,
        truncated: false,
        sources: [],
      },
    ],
  }
}

function childPage(turns: ActTurnTrace[], nextAfter: Nullable<number> = null): ActTracePage {
  return {
    rootSessionId: 's',
    sessionId: 'agent:s:job-1',
    branches: [],
    turns,
    sessionActivity: {
      scope: 'session',
      sessionId: 'agent:s:job-1',
      entries: [],
      nextAfter: null,
      snapshotVersion: 1,
    },
    accounting: {
      programs: {
        initial: 0,
        syntaxErrors: 0,
        initialSyntaxErrorRate: null,
        automatic: 0,
        retries: 0,
        localRepairSuccessRate: null,
        repairTokens: 0,
        visible: 0,
        failures: 0,
        visibleFailureRate: null,
      },
      modelRequests: { known: 0, unknown: turns.length, inflight: 0 },
    },
    nextAfter,
    snapshotVersion: 1,
  }
}

void test('phase origin and historical turn times survive a cold board and late live registration', async () => {
  const { emitted, board: target } = board()
  const startedAt = Date.now() - 1000
  const job = {
    id: 'job-1',
    sessionId: 'agent:s:job-1',
    parentSessionId: 's',
    profile: 'worker',
    status: 'running' as const,
  }
  target.live(job, { type: 'turn', runId: 'new-run', turnId: 'new-turn' })
  target.live(job, {
    type: 'accepted',
    runId: 'new-run',
    turnId: 'new-turn',
    text: 'current',
    ref: { sessionId: job.sessionId, id: 'current' },
  })
  target.trace(trace([agent({ startedAt })]), anchorOf)
  assert.equal(emitted.at(-1)!.startedAt, startedAt)
  assert(
    emitted.at(-1)!.activity!.find((item) => item.payload.runId === 'new-run')!.timestamp! >=
      startedAt
  )
  const original = childTurn(1)
  const old = {
    ...original,
    request: { ...original.request, createdAt: new Date(1000).toISOString() },
  }
  await target.refresh(async () => childPage([old]))
  const restored = emitted.at(-1)!
  assert.equal(
    restored.activity!.find((item) => item.payload.turnId === old.turnId)!.timestamp,
    1000
  )
  assert.equal(restored.startedAt, startedAt)
  target.trace(trace([agent({ startedAt })]), anchorOf)
  assert.equal(emitted.at(-1)!.startedAt, startedAt)
})

void test('resuming a child preserves agent identity across execution cards', () => {
  const { emitted, board: target } = board()
  target.trace(trace([agent({ title: '整理资料' })]), anchorOf)
  target.trace(
    trace([agent({ executionId: 'later-execution', title: '复核资料', task: '继续复核' })]),
    anchorOf
  )
  assert.notEqual(emitted[0]?.id, emitted[1]?.id)
  assert.equal(emitted[0]?.agentId, 'job-1')
  assert.equal(emitted[1]?.agentId, 'job-1')
  assert.deepEqual(
    emitted.map((item) => item.title),
    ['整理资料', '复核资料']
  )
  assert.equal(emitted[1]?.task, '继续复核')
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

void test('person-bound children project the member name while anonymous workers stay unnamed', () => {
  const emitted: ConversationAgentProjection[] = []
  const target = new ConversationAgentBoard(
    (payload) => emitted.push(payload),
    () => 'provider/model',
    (profile) => (profile === 'person-1' ? '程墨' : null)
  )
  target.trace(
    trace([
      agent({ profile: 'person-1' }),
      agent({ id: 'anonymous', sessionId: 'agent:s:anonymous' }),
    ]),
    anchorOf
  )
  assert.equal(emitted[0]?.personName, '程墨')
  assert.equal(emitted[1]?.personName, undefined)
  target.trace(trace([agent({ profile: 'person-1', status: 'completed' })]), anchorOf)
  target.settle()
  assert.equal(emitted.findLast((item) => item.agentId === 'job-1')?.personName, '程墨')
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
      programs: {
        initial: 0,
        syntaxErrors: 0,
        initialSyntaxErrorRate: null,
        automatic: 0,
        retries: 0,
        localRepairSuccessRate: null,
        repairTokens: 0,
        visible: 0,
        failures: 0,
        visibleFailureRate: null,
      },
      modelRequests: { known: 0, unknown: 2, inflight: 0 },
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
      programs: {
        initial: 0,
        syntaxErrors: 0,
        initialSyntaxErrorRate: null,
        automatic: 0,
        retries: 0,
        localRepairSuccessRate: null,
        repairTokens: 0,
        visible: 0,
        failures: 0,
        visibleFailureRate: null,
      },
      modelRequests: { known: 0, unknown: 1, inflight: 0 },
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

void test('restoring multiple history pages publishes one complete snapshot instead of every prefix', async () => {
  const { emitted, board: target } = board()
  target.trace(trace([agent()]), anchorOf)
  emitted.length = 0
  await target.refresh(async (query) =>
    query?.after === 0
      ? childPage([childTurn(1), childTurn(2)], 3)
      : childPage([childTurn(4), childTurn(5)])
  )
  assert.equal(emitted.length, 1)
  assert.equal(emitted[0]!.activity!.length, 4)
  assert.match(JSON.stringify(emitted[0]!.activity), /第 5 段已保存正文/)
  await target.refresh(async () => childPage([childTurn(5)]))
  assert.equal(emitted.length, 1)
})

void test('live child events publish immediately while the next history page is pending', async () => {
  const { emitted, board: target } = board()
  target.trace(trace([agent()]), anchorOf)
  emitted.length = 0
  let release!: (page: ActTracePage) => void
  let entered!: () => void
  const waiting = new Promise<void>((resolve) => {
    entered = resolve
  })
  const refresh = target.refresh(async (query) => {
    if (query?.after === 0) return childPage([childTurn(1)], 2)
    entered()
    return new Promise<ActTracePage>((resolve) => {
      release = resolve
    })
  })
  await waiting
  assert.equal(emitted.length, 0)
  const job = {
    id: 'job-1',
    sessionId: 'agent:s:job-1',
    parentSessionId: 's',
    profile: 'worker',
    status: 'running' as const,
  }
  target.live(job, { type: 'turn', runId: 'live-run', turnId: 'live-turn' })
  target.live(job, {
    type: 'accepted',
    runId: 'live-run',
    turnId: 'live-turn',
    text: '实时进展',
    ref: { sessionId: job.sessionId, id: 'live-result' },
  })
  assert.equal(emitted.length, 1)
  assert.match(JSON.stringify(emitted[0]!.activity), /实时进展/)
  assert.match(JSON.stringify(emitted[0]!.activity), /第 1 段已保存正文/)
  release(childPage([childTurn(3)]))
  await refresh
  assert.equal(emitted.length, 2)
  assert.equal(emitted.at(-1)!.activity!.length, 3)
})

for (const reason of ['read-failed', 'cancelled']) {
  void test(`a ${reason} history read publishes its already restored contents before rejecting`, async () => {
    const { emitted, board: target } = board()
    target.trace(trace([agent()]), anchorOf)
    emitted.length = 0
    const error = new Error(reason)
    await assert.rejects(
      target.refresh(async (query) => {
        if (query?.after === 0) return childPage([childTurn(1), childTurn(2)], 3)
        if (reason === 'cancelled') {
          const controller = new AbortController()
          controller.abort(error)
          controller.signal.throwIfAborted()
        }
        throw error
      }),
      (caught) => caught === error
    )
    assert.equal(emitted.length, 1)
    assert.equal(emitted[0]!.activity!.length, 2)
    await target.refresh(async () => childPage([childTurn(1), childTurn(2), childTurn(3)]))
    assert.equal(emitted.length, 2)
    assert.equal(emitted.at(-1)!.activity!.length, 3)
  })
}

void test('a terminal history refresh publishes the final answer and settled cards together', async () => {
  const { emitted, board: target } = board()
  target.trace(trace([agent({ status: 'completed', answer: '最后结果' })]), anchorOf)
  emitted.length = 0
  const child: ActTurnTrace = {
    ...childTurn(1),
    executions: [1, 2].map((position) => ({
      executionId: `queued-${position}`,
      position,
      status: 'queued',
      failure: null,
      durationMs: null,
      source: '// 未结束卡片',
      sourceTruncated: false,
    })),
  }
  await target.refresh(async () => childPage([child]))
  assert.equal(emitted.length, 1)
  const final = emitted[0]!
  assert.equal(final.status, 'completed')
  assert.equal(final.answer, '最后结果')
  assert.equal(final.activity!.length, 3)
  assert.deepEqual(
    final.activity!.flatMap((item) =>
      item.kind === 'conversation-script' ? [item.payload.status] : []
    ),
    ['cancelled', 'cancelled']
  )
  await target.refresh(async () => {
    throw new Error('settled threads must not be read again')
  })
  assert.equal(emitted.length, 1)
})

void test('a failed final snapshot publication remains readable and retries without losing history', async () => {
  const delivered: ConversationAgentProjection[] = []
  let fail = true
  const error = new Error('sink failed once')
  const target = new ConversationAgentBoard((payload) => {
    if (payload.activity?.length && fail) {
      fail = false
      throw error
    }
    delivered.push(payload)
  })
  target.trace(trace([agent({ status: 'completed', answer: '最终成果' })]), anchorOf)
  const page = childPage([childTurn(1), childTurn(2)])
  await assert.rejects(
    target.refresh(async () => page),
    (caught) => caught === error
  )
  assert.equal(delivered.length, 1)
  let reads = 0
  await target.refresh(async (query) => {
    reads += 1
    assert.equal(query?.after, 0)
    return page
  })
  assert.equal(reads, 1)
  assert.equal(delivered.length, 2)
  assert.equal(delivered.at(-1)!.activity!.length, 2)
  assert.equal(delivered.at(-1)!.answer, '最终成果')
  await target.refresh(async () => {
    throw new Error('delivered terminal history is already settled')
  })
})

void test('a failed live publication does not mark the same content as already delivered', () => {
  const delivered: ConversationAgentProjection[] = []
  let fail = true
  const error = new Error('live sink failed once')
  const target = new ConversationAgentBoard((payload) => {
    if (payload.activity?.length && fail) {
      fail = false
      throw error
    }
    delivered.push(payload)
  })
  target.trace(trace([agent()]), anchorOf)
  const job = {
    id: 'job-1',
    sessionId: 'agent:s:job-1',
    parentSessionId: 's',
    profile: 'worker',
    status: 'running' as const,
  }
  target.live(job, { type: 'turn', runId: 'child-run', turnId: 'child-turn' })
  const accepted = {
    type: 'accepted' as const,
    runId: 'child-run',
    turnId: 'child-turn',
    text: '可重发的结果',
    ref: { sessionId: job.sessionId, id: 'child-result' },
  }
  assert.throws(
    () => target.live(job, accepted),
    (caught) => caught === error
  )
  assert.equal(delivered.length, 1)
  target.live(job, accepted)
  assert.equal(delivered.length, 2)
  assert.match(JSON.stringify(delivered.at(-1)!.activity), /可重发的结果/)
})

void test('child transcript shows only incoming parent replies and retains the question internally', () => {
  const { emitted, board: target } = board()
  target.trace(trace([agent()]), anchorOf)
  target.live(
    {
      id: 'job-1',
      sessionId: 'agent:s:job-1',
      parentSessionId: 's',
      profile: 'worker',
      status: 'running',
    },
    {
      type: 'interaction',
      runId: 'child-run',
      request: { id: 'q1', runId: 'child-run', kind: 'input', message: 'Which file?' },
    }
  )
  const parent: ActTurnTrace = {
    ...trace([]),
    invocations: [
      {
        id: 'reply-1',
        executionId: Execution,
        chars: 0,
        body: '',
        truncated: false,
        summary: {
          moduleId: 'velaros:agents',
          operation: 'reply',
          status: 'succeeded',
          effect: 'committed',
          input: JSON.stringify({ id: 'job-1', requestId: 'q1', value: 'index.ts' }),
          output: '',
          inputTruncated: false,
          outputTruncated: false,
        },
      },
    ],
  }
  target.trace(parent, anchorOf)
  target.trace(parent, anchorOf)
  const messages = emitted.at(-1)!.activity!.filter((item) => item.kind === 'conversation-text')
  assert.ok(messages.every((item) => isConversationTextProjection(item.payload)))
  assert.deepEqual(
    messages.map((item) => item.payload.text),
    ['index.ts']
  )
})

void test('cold child replies use answer time, remain ordered and preserve structured values', async () => {
  for (const value of [
    { text: 'plain answer' },
    { choices: ['a'], text: 'extra' },
    false,
    0,
    null,
  ]) {
    const { emitted, board: target } = board()
    const parent = { ...trace([agent()]) }
    parent.invocations = [
      {
        id: 'reply',
        executionId: Execution,
        chars: 0,
        body: '',
        truncated: false,
        summary: {
          moduleId: 'velaros:agents',
          operation: 'reply',
          status: 'succeeded',
          effect: 'committed',
          input: JSON.stringify({ id: 'job-1', requestId: 'q1', value }),
          output: '',
          inputTruncated: false,
          outputTruncated: false,
        },
      },
    ]
    target.trace(parent, anchorOf)
    const one = { ...childTurn(1) }
    one.request = { ...one.request, createdAt: new Date(1000).toISOString() }
    const record = (event: object, time: number, sequence: number) => ({
      ...one.records[0]!,
      body: JSON.stringify(event),
      sequence,
      createdAt: new Date(time).toISOString(),
    })
    one.records = [
      record({ type: 'accepted', text: 'before' }, 1100, 2),
      record(
        {
          type: 'interaction',
          runId: one.runId,
          request: { id: 'q1', message: 'hidden question' },
        },
        1200,
        3
      ),
      record({ type: 'answer', runId: one.runId, id: 'q1' }, 1500, 4),
    ]
    const two = { ...childTurn(2) }
    two.request = { ...two.request, createdAt: new Date(2000).toISOString() }
    await target.refresh(async () => childPage([one, two]))
    const activity = emitted.at(-1)!.activity!
    assert.deepEqual(
      activity.map((item) => item.timestamp),
      [1000, 1500, 2000]
    )
    assert(!JSON.stringify(activity).includes('hidden question'))
    const reply = activity[1]!
    assert.equal(reply.kind, 'conversation-text')
    if (reply.kind === 'conversation-text')
      assert.equal(
        reply.payload.text,
        value && typeof value === 'object' && Object.keys(value).length === 1 && 'text' in value
          ? value.text
          : JSON.stringify(value)
      )
    const saved = JSON.stringify(activity)
    await target.refresh(async () => childPage([two, one]))
    assert.equal(JSON.stringify(emitted.at(-1)!.activity), saved)
  }
})

void test('parent send restores by full ref and ignores unknown or peer origins', async () => {
  const { emitted, board: target } = board()
  target.trace(trace([agent()]), anchorOf)
  const turn = childTurn(1)
  const base = turn.records[0]!
  const input = {
    type: 'input',
    source: 'steer',
    runId: turn.runId,
    ref: { sessionId: 'child', id: 'input-1' },
    origin: { kind: 'parent', sessionId: 's' },
    text: '父发送',
  }
  const event = (value: object, time: number) => ({
    ...base,
    body: JSON.stringify(value),
    createdAt: new Date(time).toISOString(),
  })
  const first = {
    ...turn,
    request: { ...turn.request, createdAt: new Date(1000).toISOString() },
    records: [
      event(input, 1200),
      event({ ...input, ref: { sessionId: 'child', id: 'legacy' }, origin: undefined }, 1300),
      event(
        {
          ...input,
          ref: { sessionId: 'child', id: 'peer' },
          origin: { kind: 'peer', sessionId: 'other' },
        },
        1400
      ),
    ],
  }
  const second = {
    ...childTurn(2),
    records: [
      event(
        { type: 'input-applied', runId: turn.runId, ref: input.ref, turnId: 'child-turn-2' },
        2000
      ),
    ],
  }
  await target.refresh(async () => childPage([second, first]))
  const sends = emitted
    .at(-1)!
    .activity!.filter((item) => item.payload.id.startsWith('conversation:communication:send:'))
  assert.equal(sends.length, 1)
  assert.equal(sends[0]!.timestamp, 1200)
  if (sends[0]!.kind === 'conversation-text')
    assert.deepEqual(sends[0]!.payload.parentInput, { appliedTurnId: 'child-turn-2' })
  const saved = JSON.stringify(emitted.at(-1)!.activity)
  await target.refresh(async () => childPage([first, second]))
  assert.equal(JSON.stringify(emitted.at(-1)!.activity), saved)
})

void test('resumed submit messages share live and restored parent input projection without duplicates', async () => {
  const job = {
    id: 'job-1',
    sessionId: 'agent:s:job-1',
    parentSessionId: 's',
    profile: 'worker',
    status: 'running' as const,
  }
  const input = {
    type: 'input' as const,
    source: 'submit' as const,
    runId: 'resumed-run',
    ref: { sessionId: job.sessionId, id: 'resume-input' },
    origin: { kind: 'parent' as const, sessionId: 's' },
    text: '继续核对第二部分',
  }
  const applied = {
    type: 'input-applied' as const,
    runId: input.runId,
    ref: input.ref,
    turnId: 'resumed-turn',
  }
  const turn = childTurn(2)
  const restored = {
    ...turn,
    runId: input.runId,
    turnId: applied.turnId,
    records: [input, applied].map((value, index) => ({
      ...turn.records[0]!,
      body: JSON.stringify(value),
      createdAt: new Date(2000 + index).toISOString(),
    })),
  }
  for (const live of [true, false]) {
    const { emitted, board: target } = board()
    target.trace(trace([agent()]), anchorOf)
    if (live) {
      target.live(job, input)
      target.live(job, applied)
      assert(
        emitted
          .at(-1)!
          .activity!.some(
            (item) => isConversationTextProjection(item.payload) && item.payload.text === input.text
          )
      )
    }
    await target.refresh(async () => childPage([restored]))
    await target.refresh(async () => childPage([restored]))
    const messages = emitted
      .at(-1)!
      .activity!.filter(
        (item) =>
          item.payload.id === `conversation:communication:send:${job.sessionId}:resume-input`
      )
    assert.equal(messages.length, 1)
    assert.equal(messages[0]!.timestamp, 2000)
    assert.equal(messages[0]!.kind, 'conversation-text')
    if (messages[0]!.kind === 'conversation-text') {
      assert.equal(messages[0]!.payload.text, input.text)
      assert.deepEqual(messages[0]!.payload.parentInput, { appliedTurnId: applied.turnId })
    }
  }
})
