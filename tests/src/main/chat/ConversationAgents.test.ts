import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ActAgentSummary, ActTurnTrace } from '@velaros-ai/velaros/contracts'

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
