import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { StreamUsageTelemetryPayload } from '@velaros/ipc/protocol'

import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDisk,
} from '@/hooks/chat/state/session/chatSessionPersistence'
import { applyUsageTelemetryState } from '@/hooks/chat/state/stream/chatStreamProgressState'

function usage(fields: Partial<StreamUsageTelemetryPayload>): StreamUsageTelemetryPayload {
  return {
    kind: 'usage-telemetry',
    turn: 1,
    model: 'fixture',
    provider: 'fixture',
    inputTokens: 100,
    outputTokens: 10,
    totalTokens: 110,
    reasoningTokens: null,
    source: 'provider',
    confidence: 'high',
    timestamp: 7,
    ...fields,
  }
}

void test('long conversations retain all reported usage beyond 200 requests, including same-millisecond completions', () => {
  let session = createSession()
  for (let index = 0; index < 251; index++)
    session = applyUsageTelemetryState(session, usage({ requestId: `run:${index}` })).session
  assert.equal(session.runtime.usageTelemetry.length, 251)
  assert.equal(
    session.runtime.usageTelemetry.reduce((sum, entry) => sum + (entry.inputTokens ?? 0), 0),
    25100
  )
  const reopened = restoreSessionFromDisk(JSON.parse(serializeSessionForDisk(session)))
  assert.deepEqual(reopened.runtime.usageTelemetry, session.runtime.usageTelemetry)
})

void test('a corrected or replayed usage report replaces its request and retains its original accounting time', () => {
  const first = applyUsageTelemetryState(createSession(), usage({ requestId: 'run:1' })).session
  const replayed = applyUsageTelemetryState(
    first,
    usage({ requestId: 'run:1', timestamp: 99, inputTokens: 120 })
  ).session
  assert.equal(replayed.runtime.usageTelemetry.length, 1)
  assert.equal(replayed.runtime.usageTelemetry[0]?.inputTokens, 120)
  assert.equal(replayed.runtime.usageTelemetry[0]?.timestamp, 7)
  assert.equal(first.runtime.usageTelemetry[0]?.inputTokens, 100)
})

void test('legacy replay identity also includes the provider and model', () => {
  const first = applyUsageTelemetryState(createSession(), usage({})).session
  const repeated = applyUsageTelemetryState(first, usage({})).session
  const other = applyUsageTelemetryState(repeated, usage({ model: 'second-model' })).session
  assert.equal(repeated.runtime.usageTelemetry.length, 1)
  assert.equal(other.runtime.usageTelemetry.length, 2)
})
