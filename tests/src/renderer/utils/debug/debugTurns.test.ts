import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ChatDebugTracePage, ChatDebugTurn } from '@velaros/ipc'

import { translateMessage } from '../../../../../src/renderer/src/i18n/core/i18n.shared'
import {
  debugRunTimeline,
  debugTraceBranchOptions,
  debugTraceRefreshCursor,
  debugTraceTotals,
  debugTurnTone,
  formatDebugCache,
  formatDebugDuration,
  formatDebugModel,
  mergeDebugTraceBranches,
  mergeDebugTracePage,
} from '../../../../../src/renderer/src/utils/debug/debugTurns'

void test('branch task titles survive branch selection and incremental pages without parent turns', () => {
  const root = page([
    turn(10, {
      agents: [
        {
          id: 'worker',
          sessionId: 'agent:opaque-hash',
          profile: 'worker',
          status: 'running',
          title: '核验销售数据',
          task: '核对退货和订单口径。',
          error: null,
          answer: '',
          durationMs: null,
        },
      ],
    }),
  ])
  root.branches = [
    { sessionId: 'agent:opaque-hash', kind: 'agent', status: 'active' },
    { sessionId: 'context:opaque-hash', kind: 'context', status: 'closed' },
  ]
  const catalog = mergeDebugTraceBranches([], root)
  const child = page([], 'agent:opaque-hash')
  child.branches = [{ ...root.branches[0]!, status: 'closed' }]
  const refreshed = mergeDebugTraceBranches(catalog, child)
  const options = debugTraceBranchOptions(refreshed, 'unlisted-hash', (key, params) =>
    translateMessage('zh-CN', key, params)
  )
  assert.equal(refreshed[0]!.status, 'closed')
  assert.deepEqual(
    options.map((option) => option.label),
    ['核验销售数据', '上下文整理 1', '子任务 2']
  )
  assert.equal(options[0]!.value, 'agent:opaque-hash')
  assert.deepEqual(mergeDebugTraceBranches([], page([])), [])
})

void test('long task titles are bounded without changing the branch identity', () => {
  const options = debugTraceBranchOptions(
    [{ sessionId: 'worker-id', kind: 'agent', status: 'active', title: '核验'.repeat(60) }],
    null,
    (key, params) => translateMessage('en-US', key, params)
  )
  assert.equal(options[0]!.label.length, 41)
  assert.equal(options[0]!.value, 'worker-id')
})

function turn(sequence: number, overrides: Partial<ChatDebugTurn> = {}): ChatDebugTurn {
  return {
    turnId: `turn-${sequence}`,
    runId: 'run',
    turn: sequence / 10,
    repair: 0,
    sequence,
    model: 'gpt-5.5',
    admission: { inputTokens: 100, precision: 'estimate', outputTokens: 4096 },
    usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 40, cacheWriteTokens: 0 },
    timing: { observationMs: null, contextMs: 5, modelMs: 1_000, firstTextMs: 300 },
    response: 'accepted',
    finish: 'stop',
    error: null,
    message: '',
    done: false,
    executions: [],
    observe: null,
    agents: [],
    completions: [],
    states: [],
    gaps: [],
    detail: {
      request: null,
      instructionManifest: '',
      response: '',
      responseTruncated: false,
      decision: '',
      decisionTruncated: false,
    },
    ...overrides,
  }
}

function page(turns: ChatDebugTurn[], sessionId = 'root', omitted = 0): ChatDebugTracePage {
  return { contextId: 'context', contexts: [], sessionId, branches: [], turns, omitted }
}

void test('one chronological list keeps equal ids and sequences isolated across contexts and branches', () => {
  const current = page([
    turn(10, { requestedAt: '2026-10-15T13:00:00Z' }),
    turn(20, { runId: 'next', requestedAt: '2026-10-15T15:00:00Z' }),
  ])
  const older = {
    ...page([turn(10)]),
    contextId: 'old',
    contexts: [
      {
        id: 'old',
        isCurrent: false,
        personId: null,
        createdAt: Date.parse('2026-10-15T10:00:00Z'),
      },
    ],
  }
  const child = page([turn(10, { requestedAt: '2026-10-15T14:00:00Z' })], 'worker')
  const runs = [...debugRunTimeline('root', [current, child, older]).values()]
  assert.deepEqual(
    runs.map((run) => [run.number, run.page.contextId, run.page.sessionId, run.runId]),
    [
      [1, 'old', 'root', 'run'],
      [2, 'context', 'root', 'run'],
      [3, 'context', 'worker', 'run'],
      [4, 'context', 'root', 'next'],
    ]
  )
  assert.equal(new Set(runs.map((run) => run.key)).size, 4)
  assert.ok(runs.every((run) => run.page.turns.length === 1))
  assert.equal(runs[1]?.key, [...debugRunTimeline('root', [current]).keys()][0])
})

const cursor = (sequence: number) => ({ contextId: 'context', sequence })

const execution = (status: ChatDebugTurn['executions'][number]['status']) => ({
  executionId: status,
  kind: 'execute' as const,
  status,
  failure: null,
  durationMs: 10,
  source: '',
  sourceTruncated: false,
  calls: [],
})

void describe('debug panel turns', () => {
  void test('model labels show the provider once while retaining a different publisher namespace', () => {
    assert.equal(formatDebugModel('velar-dev/velar-dev/gpt-5.6-sol'), 'velar-dev/gpt-5.6-sol')
    assert.equal(formatDebugModel('local/local/local/model'), 'local/model')
    assert.equal(formatDebugModel('openrouter/openai/gpt-5.6'), 'openrouter/openai/gpt-5.6')
    assert.equal(formatDebugModel('gpt-5.6'), 'gpt-5.6')
    assert.equal(formatDebugModel(null), null)
  })
  void test('an incremental read starts after the second-to-last turn, so the last one is read again', () => {
    assert.equal(debugTraceRefreshCursor(null), null)
    assert.equal(debugTraceRefreshCursor(page([turn(10)])), null)
    assert.deepEqual(debugTraceRefreshCursor(page([turn(10), turn(20), turn(30)])), cursor(20))
  })

  void test('an incremental page replaces the turns after the cursor and keeps the earlier ones', () => {
    const previous = page([turn(10), turn(20), turn(30, { response: null })], 'root', 2)
    const merged = mergeDebugTracePage(previous, page([turn(30), turn(40)]), cursor(20))
    assert.deepEqual(
      merged.turns.map((item) => [item.sequence, item.response]),
      [
        [10, 'accepted'],
        [20, 'accepted'],
        [30, 'accepted'],
        [40, 'accepted'],
      ]
    )
    assert.equal(merged.omitted, 2)
    // 整页读（没有 after）或换了会话时整页替换
    assert.equal(mergeDebugTracePage(previous, page([turn(50)]), null).turns.length, 1)
    assert.equal(
      mergeDebugTracePage(previous, page([turn(50)], 'branch'), cursor(20)).turns.length,
      1
    )
  })

  void test('an earlier asynchronous execution stays in the refresh window until it settles', () => {
    const snapshot = page([
      turn(10),
      turn(20, { executions: [execution('running')] }),
      turn(30),
      turn(40),
    ])
    assert.deepEqual(debugTraceRefreshCursor(snapshot), cursor(10))
    const settled = mergeDebugTracePage(
      snapshot,
      page([turn(20, { executions: [execution('succeeded')] }), turn(30), turn(40)]),
      cursor(10)
    )
    assert.equal(settled.turns[1]?.executions[0]?.status, 'succeeded')
    assert.deepEqual(debugTraceRefreshCursor(settled), cursor(30))
  })

  void test('the panel retains every turn after incremental refresh', () => {
    const previous = page(Array.from({ length: 200 }, (_, index) => turn((index + 1) * 10)))
    // 重读最后一个回合并追加一个，保留全部 201 个回合
    const merged = mergeDebugTracePage(previous, page([turn(2_000), turn(2_010)]), cursor(1_990))
    assert.equal(merged.turns.length, 201)
    assert.equal(merged.omitted, 0)
    assert.equal(merged.turns[0]!.sequence, 10)
    assert.equal(merged.turns.at(-1)!.sequence, 2_010)
  })

  void test('a new execution context replaces old turns even when its request sequences restart', () => {
    const previous = page([turn(10), turn(20), turn(30)])
    const next = { ...page([turn(10)]), contextId: 'another-context' }
    assert.equal(mergeDebugTracePage(previous, next, cursor(20)), next)
    assert.equal(
      mergeDebugTracePage(previous, page([turn(30)]), {
        contextId: 'another-context',
        sequence: 20,
      }).turns.length,
      1
    )
  })

  void test('a turn is coloured by what went wrong first: failure, then still running, then warnings', () => {
    assert.equal(debugTurnTone(turn(10)), 'neutral')
    assert.equal(debugTurnTone(turn(10, { response: 'rejected' })), 'error')
    assert.equal(debugTurnTone(turn(10, { executions: [execution('failed')] })), 'error')
    assert.equal(debugTurnTone(turn(10, { response: null })), 'running')
    assert.equal(debugTurnTone(turn(10, { executions: [execution('queued')] })), 'running')
    assert.equal(debugTurnTone(turn(10, { executions: [execution('running')] })), 'running')
    const blocked = {
      completed: false,
      reason: 'STALE_OBSERVATION',
      recovery: 'refresh',
    }
    assert.equal(debugTurnTone(turn(10, { completions: [blocked] })), 'warning')
    assert.equal(debugTurnTone(turn(10, { gaps: ['部分执行证据缺失'] })), 'warning')
    const passed = { completed: true, reason: null, recovery: null }
    assert.equal(debugTurnTone(turn(10, { completions: [passed] })), 'success')
  })

  void test('cache rates distinguish missing and explicit zero reads and use known inputs', () => {
    const unknown = turn(20, {
      usage: { inputTokens: 200, outputTokens: 15, cacheReadTokens: null, cacheWriteTokens: 0 },
    })
    assert.deepEqual(debugTraceTotals([turn(10), unknown, turn(30, { usage: null })]), {
      inputTokens: 300,
      cacheReadTokens: 40,
      cacheInputTokens: 100,
      outputTokens: 25,
      modelMs: 3_000,
    })
    assert.equal(formatDebugCache('zh-CN', null, 200), '—')
    assert.equal(formatDebugCache('zh-CN', 0, 200), '0 · 0%')
    assert.equal(formatDebugCache('zh-CN', 40, 100), '40 · 40%')
    assert.equal(formatDebugCache('zh-CN', 101, 100), '—')
  })

  void test('durations read as milliseconds under a second and seconds after', () => {
    assert.equal(formatDebugDuration(null), '—')
    assert.equal(formatDebugDuration(250.4), '250ms')
    assert.equal(formatDebugDuration(8_721), '8.7s')
  })
})
