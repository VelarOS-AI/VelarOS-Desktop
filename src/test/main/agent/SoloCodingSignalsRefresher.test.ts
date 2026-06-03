/**
 * @test-meta
 * title: Solo coding signals refresher
 * summary: 主进程 · 智能体：验证 SoloLoop codingSignals 定时刷新与失败降级编排。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import type { CodingContextSignals } from '@velaros/agent-runtime'
import { refreshSoloCodingSignalsForTurn } from '@velaros/agent-runtime'

function signals(workspaceRoot: string): CodingContextSignals {
  return {
    workspaceRoot,
    projectMemory: null,
    taskMemory: null,
    currentPaths: [],
    taskPathHints: [],
    structuralPaths: [],
    symbolHints: [],
    recentSessions: [],
    knowledgeHits: [],
    codeKnowledgeHits: [],
    verificationPlan: null,
  }
}

function logSink() {
  const logs: Array<{ level: 'info' | 'warn'; message: string; payload: unknown }> = []
  return {
    logs,
    log: {
      info: (message: string, payload: unknown) => {
        logs.push({ level: 'info', message, payload })
      },
      warn: (message: string, payload: unknown) => {
        logs.push({ level: 'warn', message, payload })
      },
    },
  }
}

test('refreshSoloCodingSignalsForTurn refreshes on the configured solo interval', async () => {
  const previous = signals('/repo-before')
  const next = signals('/repo-after')
  const history = [{ role: 'user', content: '继续' }] satisfies ModelMessage[]
  const emitted: unknown[] = []
  const { log, logs } = logSink()
  let refreshCalls = 0

  const skipped = await refreshSoloCodingSignalsForTurn({
    currentSignals: previous,
    turn: 2,
    history,
    refreshCodingSignals: async () => {
      refreshCalls += 1
      return next
    },
    events: { emitRuntime: (payload) => emitted.push(payload) },
    log,
  })

  assert.equal(skipped, previous)
  assert.equal(refreshCalls, 0)
  assert.equal(emitted.length, 0)

  const refreshed = await refreshSoloCodingSignalsForTurn({
    currentSignals: previous,
    turn: 4,
    history,
    refreshCodingSignals: async (inputHistory) => {
      refreshCalls += 1
      assert.equal(inputHistory, history)
      return next
    },
    events: { emitRuntime: (payload) => emitted.push(payload) },
    log,
  })

  assert.equal(refreshed, next)
  assert.equal(refreshCalls, 1)
  assert.deepEqual(emitted, [{ kind: 'phase', teamPhase: 'collecting-context' }])
  assert.deepEqual(
    logs.map((entry) => [entry.level, entry.message]),
    [
      ['info', 'coding context refresh start'],
      ['info', 'coding context refresh end'],
    ]
  )
})

test('refreshSoloCodingSignalsForTurn keeps previous signals when refresh fails', async () => {
  const previous = signals('/repo-before')
  const history = [{ role: 'user', content: '继续' }] satisfies ModelMessage[]
  const emitted: unknown[] = []
  const { log, logs } = logSink()

  const result = await refreshSoloCodingSignalsForTurn({
    currentSignals: previous,
    turn: 4,
    history,
    refreshCodingSignals: async () => {
      throw new Error('context source unavailable')
    },
    events: { emitRuntime: (payload) => emitted.push(payload) },
    log,
  })

  assert.equal(result, previous)
  assert.deepEqual(emitted, [{ kind: 'phase', teamPhase: 'collecting-context' }])
  assert.equal(logs.at(-1)?.level, 'warn')
  assert.equal(logs.at(-1)?.message, '刷新编码信号失败')
})
