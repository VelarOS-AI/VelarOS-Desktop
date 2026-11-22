import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { StreamUsageTelemetryPayload } from '@velaros/ipc/protocol'

import { summarizeChatTaskUsage } from '@/features/chat/components/taskUsageSummary.pure'
import { createUsageLedger, updateUsageLedger } from '@/hooks/chat/state/session/chatUsageLedger'

function usage(
  requestId: string,
  fields: Partial<StreamUsageTelemetryPayload> = {}
): StreamUsageTelemetryPayload {
  return {
    kind: 'usage-telemetry',
    requestId,
    turn: 1,
    model: 'fixture',
    inputTokens: 1000,
    outputTokens: 10,
    totalTokens: 1010,
    reasoningTokens: null,
    cacheReadInputTokens: 800,
    source: 'provider',
    confidence: 'high',
    coverage: 'known',
    timestamp: 100,
    ...fields,
  }
}

void test('cache numerator and denominator use the same known requests, excluding inflight and old tasks', () => {
  const records = createUsageLedger([
    usage('known'),
    usage('zero', { inputTokens: 200, cacheReadInputTokens: 0 }),
    usage('input-only', { inputTokens: 5000, cacheReadInputTokens: undefined }),
    usage('cache-only', { inputTokens: null, cacheReadInputTokens: 500 }),
    usage('unknown', { inputTokens: null, cacheReadInputTokens: undefined, coverage: 'unknown' }),
    usage('inflight', { inputTokens: 100, cacheReadInputTokens: 100, coverage: 'inflight' }),
    usage('auxiliary', { scope: 'auxiliary', inputTokens: 9000, cacheReadInputTokens: 9000 }),
    usage('context:legacy:turn', { inputTokens: 1000, cacheReadInputTokens: 1000 }),
    usage('output-missing', {
      inputTokens: 300,
      outputTokens: null,
      cacheReadInputTokens: 200,
      coverage: 'unknown',
    }),
    usage('prior', { timestamp: 1 }),
  ])
  const summary = summarizeChatTaskUsage(records, 50)
  assert.equal(summary.requests, 7)
  assert.equal(summary.cacheKnownRequests, 3)
  assert.equal(summary.cacheKnownInputTokens, 1500)
  assert.equal(summary.cacheKnownReadTokens, 1000)
  assert.equal(summary.inputTokens, 6600)
})

void test('late accounting replaces a request instead of increasing coverage; empty tasks stay empty', () => {
  const initial = createUsageLedger([
    usage('request', { inputTokens: null, cacheReadInputTokens: undefined, coverage: 'unknown' }),
  ])
  assert.equal(summarizeChatTaskUsage(initial).cacheKnownRequests, 0)
  const updated = updateUsageLedger(initial, usage('request', { timestamp: 200 }))
  const summary = summarizeChatTaskUsage(updated)
  assert.equal(summary.requests, 1)
  assert.equal(summary.cacheKnownRequests, 1)
  assert.equal(summary.cacheKnownReadTokens, 800)
  assert.equal(
    summarizeChatTaskUsage(
      updateUsageLedger(updated, usage('request', { cacheReadInputTokens: null }))
    ).cacheKnownReadTokens,
    800
  )
  assert.equal(summarizeChatTaskUsage(undefined).requests, 0)
})
