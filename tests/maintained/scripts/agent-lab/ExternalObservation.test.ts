import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  observedToolResultIsError,
  recommendExternalObservationAction,
  resolveObservedAbortSession,
  summarizeObservedTurns,
  summarizeObservedContextCompactions,
} from '../../../../src/devtools/agent-lab/ExternalObservation'
import { classifyScenarioContextCoverage } from '../../../../src/devtools/agent-lab/scenarios/Diagnostics'

void test('counts only real context migrations as compactions', () => {
  assert.deepEqual(
    summarizeObservedContextCompactions([
      { cause: 'request-epoch', beforeTokens: 10_000, afterTokens: 10_000 },
      { cause: 'distill', beforeTokens: 80_000, afterTokens: 35_000 },
      { cause: 'manual', beforeTokens: 50_000, afterTokens: 30_000 },
    ]),
    { contextCompactions: 2, contextTokensSaved: 65_000 }
  )
})

void test('keeps termination under the external supervisor while escalating stalled progress', () => {
  const healthy = recommendExternalObservationAction(
    {
      running: true,
      noProgressMs: 5_000,
      toolErrors: 0,
      repeatedCalls: 0,
      modelRequestErrors: 0,
      modelStreamStalls: 0,
    },
    60_000
  )
  assert.equal(healthy.supervisorRecommendation, 'continue')

  const inspect = recommendExternalObservationAction(
    {
      running: true,
      noProgressMs: 60_000,
      toolErrors: 0,
      repeatedCalls: 0,
      modelRequestErrors: 0,
      modelStreamStalls: 0,
    },
    60_000
  )
  assert.equal(inspect.supervisorRecommendation, 'inspect')

  const abortCandidate = recommendExternalObservationAction(
    {
      running: true,
      noProgressMs: 120_000,
      toolErrors: 0,
      repeatedCalls: 0,
      modelRequestErrors: 0,
      modelStreamStalls: 0,
    },
    60_000
  )
  assert.equal(abortCandidate.supervisorRecommendation, 'consider-abort')

  const toolErrorLoop = recommendExternalObservationAction(
    {
      running: true,
      noProgressMs: 0,
      toolErrors: 5,
      repeatedCalls: 3,
      modelRequestErrors: 0,
      modelStreamStalls: 0,
    },
    60_000
  )
  assert.equal(toolErrorLoop.supervisorRecommendation, 'consider-abort')
  assert.match(toolErrorLoop.supervisorReasons.join('\n'), /工具错误已累计 5 次/)

  const completedWithHistory = recommendExternalObservationAction(
    {
      running: false,
      noProgressMs: 0,
      toolErrors: 5,
      repeatedCalls: 3,
      modelRequestErrors: 0,
      modelStreamStalls: 0,
    },
    60_000
  )
  assert.equal(completedWithHistory.supervisorRecommendation, 'inspect')
})

void test('supervised abort refuses an active-file handoff race', () => {
  assert.equal(
    resolveObservedAbortSession({
      sessionId: 'observed-session',
      activeSessionId: 'observed-session',
      activePathProvided: true,
    }),
    'observed-session'
  )
  assert.throws(
    () =>
      resolveObservedAbortSession({
        sessionId: 'observed-session',
        activeSessionId: 'next-session',
        activePathProvided: true,
      }),
    /active session changed before abort/
  )
  assert.throws(
    () =>
      resolveObservedAbortSession({
        activeSessionId: 'observed-session',
        activePathProvided: true,
      }),
    /requires --session/
  )
})

void test('reports whether a long task actually exercised context pressure', () => {
  assert.equal(
    classifyScenarioContextCoverage({ peakContextPercent: 13.49, contextCompactions: 0 }),
    'not-exercised'
  )
  assert.equal(
    classifyScenarioContextCoverage({ peakContextPercent: 72, contextCompactions: 0 }),
    'pressure-without-compaction'
  )
  assert.equal(
    classifyScenarioContextCoverage({ peakContextPercent: 45, contextCompactions: 1 }),
    'compaction-observed'
  )
})

void test('uses the cumulative runtime turn count when the debug window has rolled over', () => {
  assert.equal(
    summarizeObservedTurns({
      turnCount: 34,
      turns: Array.from({ length: 24 }, (_, index) => ({ turn: index + 11 })),
      executionSpans: { turnCount: 36 },
    }),
    36
  )
})

void test('does not count successful tool payloads with error null as tool errors', () => {
  assert.equal(
    observedToolResultIsError({
      type: 'tool-result',
      output: { type: 'text', value: JSON.stringify({ ok: true, error: null }) },
    }),
    false
  )
  assert.equal(
    observedToolResultIsError({
      type: 'tool-result',
      output: { type: 'text', value: JSON.stringify({ ok: false, error: 'timeout' }) },
    }),
    true
  )
  assert.equal(
    observedToolResultIsError({
      type: 'tool-result',
      output: { type: 'error-text', value: JSON.stringify({ error: null }) },
    }),
    true
  )
})
