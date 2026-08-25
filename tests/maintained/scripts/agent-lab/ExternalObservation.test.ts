import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  recommendExternalObservationAction,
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
