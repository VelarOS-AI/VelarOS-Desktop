import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { StreamUsageTelemetryPayload } from '@velaros/ipc/protocol'

import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDisk,
} from '@/hooks/chat/state/session/chatSessionPersistence'
import {
  createUsageLedger,
  createUsageLedgerAggregation,
  updateUsageLedger,
  usageLedgerHistoryPage,
  usageLedgerPage,
  usageLedgerTotals,
} from '@/hooks/chat/state/session/chatUsageLedger'
import { applyUsageTelemetryState } from '@/hooks/chat/state/stream/chatStreamProgressState'
import { projectConversationRuntimeForUi } from '@/runtime/conversation/projectProductConversationForUi'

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

void test('late accounting preserves the original model, provider and reported charge across a later model selection', () => {
  const initial = createUsageLedger([
    usage({
      requestId: 'persistent-request',
      model: 'original',
      provider: 'first-provider',
      costUsd: 0.4,
      coverage: 'unknown',
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
    }),
  ])
  const corrected = updateUsageLedger(
    initial,
    usage({
      requestId: 'persistent-request',
      model: '',
      provider: undefined,
      inputTokens: 300,
      outputTokens: 20,
      totalTokens: 320,
      coverage: 'known',
      timestamp: 500,
    })
  )
  const row = usageLedgerPage(corrected)[0]
  assert.equal(row.provider, 'first-provider')
  assert.equal(row.model, 'original')
  assert.equal(row.costUsd, 0.4)
  assert.equal(row.timestamp, 7)
  assert.equal(usageLedgerTotals(corrected).inputTokens, 300)
  assert.equal(usageLedgerTotals(initial).unknownRequests, 1)
  const replayed = updateUsageLedger(
    corrected,
    usage({
      requestId: 'persistent-request',
      model: 'later-selected',
      provider: 'later-provider',
      inputTokens: 300,
      outputTokens: 20,
      coverage: 'known',
    })
  )
  assert.equal(usageLedgerPage(replayed)[0].provider, 'first-provider')
  assert.equal(usageLedgerPage(replayed)[0].model, 'original')
})

void test('long conversations retain all reported usage beyond 200 requests, including same-millisecond completions', () => {
  let session = createSession()
  for (let index = 0; index < 251; index++)
    session = applyUsageTelemetryState(session, usage({ requestId: `run:${index}` })).session
  assert.equal(usageLedgerPage(session.runtime.usageTelemetry).length, 251)
  assert.equal(
    usageLedgerPage(session.runtime.usageTelemetry).reduce(
      (sum, entry) => sum + (entry.inputTokens ?? 0),
      0
    ),
    25100
  )
  const reopened = restoreSessionFromDisk(JSON.parse(serializeSessionForDisk(session)))
  assert.deepEqual(
    usageLedgerPage(reopened.runtime.usageTelemetry),
    usageLedgerPage(session.runtime.usageTelemetry)
  )
})

void test('a corrected or replayed usage report replaces its request and retains its original accounting time', () => {
  const first = applyUsageTelemetryState(createSession(), usage({ requestId: 'run:1' })).session
  const replayed = applyUsageTelemetryState(
    first,
    usage({ requestId: 'run:1', timestamp: 99, inputTokens: 120 })
  ).session
  assert.equal(usageLedgerPage(replayed.runtime.usageTelemetry).length, 1)
  assert.equal(usageLedgerPage(replayed.runtime.usageTelemetry)[0]?.inputTokens, 120)
  assert.equal(usageLedgerPage(replayed.runtime.usageTelemetry)[0]?.timestamp, 7)
  assert.equal(usageLedgerPage(first.runtime.usageTelemetry)[0]?.inputTokens, 100)
})

void test('legacy replay identity also includes the provider and model', () => {
  const first = applyUsageTelemetryState(createSession(), usage({})).session
  const repeated = applyUsageTelemetryState(first, usage({})).session
  const other = applyUsageTelemetryState(repeated, usage({ model: 'second-model' })).session
  assert.equal(usageLedgerPage(repeated.runtime.usageTelemetry).length, 1)
  assert.equal(usageLedgerPage(other.runtime.usageTelemetry).length, 2)
})

void test('large histories support pages, old-request corrections and immutable snapshots', () => {
  let session = createSession()
  for (let index = 0; index < 20_000; index++)
    session = applyUsageTelemetryState(session, usage({ requestId: `load:${index}` })).session
  const before = session
  const firstProjection = projectConversationRuntimeForUi(before.runtime).usageTelemetry
  assert.equal(
    projectConversationRuntimeForUi({ ...before.runtime, activeTurn: 7 }).usageTelemetry,
    firstProjection
  )
  session = applyUsageTelemetryState(
    session,
    usage({ requestId: 'load:1', inputTokens: 500, timestamp: 1000 })
  ).session
  assert.notEqual(projectConversationRuntimeForUi(session.runtime).usageTelemetry, firstProjection)
  assert.equal(usageLedgerPage(session.runtime.usageTelemetry, 12_000, 50).length, 50)
  assert.equal(usageLedgerPage(session.runtime.usageTelemetry, 20_000, 50).length, 0)
  assert.equal(
    usageLedgerPage(before.runtime.usageTelemetry).find((entry) => entry.requestId === 'load:1')
      ?.inputTokens,
    100
  )
  const reopened = restoreSessionFromDisk(JSON.parse(serializeSessionForDisk(session)))
  const records = usageLedgerPage(reopened.runtime.usageTelemetry)
  assert.equal(records.length, 20_000)
  assert.equal(
    records.reduce((sum, entry) => sum + (entry.inputTokens ?? 0), 0),
    2_000_400
  )
  assert.equal(records.find((entry) => entry.requestId === 'load:1')?.timestamp, 7)
})

void test('late usage fills unknown requests and an earlier trace cannot regress known accounting', () => {
  const missing = usage({
    requestId: 'late',
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    coverage: 'unknown',
  })
  let session = applyUsageTelemetryState(createSession(), missing).session
  assert.equal(usageLedgerPage(session.runtime.usageTelemetry)[0].inputTokens, null)
  session = applyUsageTelemetryState(
    session,
    usage({ requestId: 'late', coverage: 'known' })
  ).session
  session = applyUsageTelemetryState(session, missing).session
  assert.equal(usageLedgerPage(session.runtime.usageTelemetry).length, 1)
  assert.equal(usageLedgerPage(session.runtime.usageTelemetry)[0].inputTokens, 100)
})

void test('incremental aggregation revisits only changed requests and a logarithmic merge path', () => {
  let reads = 0
  let merges = 0
  const aggregate = createUsageLedgerAggregation({
    empty: 0,
    record: (value) => {
      reads++
      return value.inputTokens ?? 0
    },
    merge: (left, right) => {
      merges++
      return left + right
    },
  })
  let ledger = createUsageLedger(
    Array.from({ length: 20_000 }, (_, index) =>
      usage({ requestId: `request:${index}`, timestamp: index, inputTokens: index % 7 })
    )
  )
  const before = ledger
  const expected = usageLedgerPage(ledger).reduce((sum, row) => sum + row.inputTokens!, 0)
  assert.equal(aggregate(ledger), expected)
  assert.equal(reads, 20_000)
  reads = merges = 0
  ledger = updateUsageLedger(ledger, usage({ requestId: 'request:3', inputTokens: 90 }))
  assert.equal(aggregate(ledger), expected + 87)
  assert.equal(reads, 1)
  assert.ok(merges < 100, `expected logarithmic recomputation, got ${merges} merges`)
  assert.equal(aggregate(before), expected)
  reads = merges = 0
  assert.equal(aggregate(ledger), expected + 87)
  assert.equal(reads, 0)
  assert.equal(merges, 0)
})

void test('chronological pages cover every request once, preserve ties and update an old page after late accounting', () => {
  const records = Array.from({ length: 113 }, (_, index) =>
    usage({
      requestId: `r:${index}`,
      timestamp: 100 + (index % 13),
      coverage: index === 1 ? 'unknown' : 'known',
      inputTokens: index === 1 ? null : 100,
      outputTokens: index === 1 ? null : 10,
      totalTokens: index === 1 ? null : 110,
      costUsd: index === 1 ? null : 0.5,
    })
  )
  let ledger = createUsageLedger(records)
  const expected = [...records].sort(
    (left, right) =>
      right.timestamp - left.timestamp ||
      (JSON.stringify(['request', left.requestId]) < JSON.stringify(['request', right.requestId])
        ? 1
        : -1)
  )
  const pages = Array.from({ length: 5 }, (_, index) =>
    usageLedgerHistoryPage(ledger, index * 25, 25)
  ).flat()
  assert.deepEqual(pages, expected)
  assert.equal(new Set(pages.map((row) => row.requestId)).size, records.length)
  assert.equal(usageLedgerTotals(ledger).unknownRequests, 1)
  assert.equal(usageLedgerTotals(ledger).unknownCostRequests, 1)
  const position = pages.findIndex((row) => row.requestId === 'r:1')
  const oldSnapshot = ledger
  ledger = updateUsageLedger(
    ledger,
    usage({ requestId: 'r:1', timestamp: 999, costUsd: 0.75, coverage: 'known' })
  )
  assert.equal(usageLedgerHistoryPage(ledger, position, 1)[0].requestId, 'r:1')
  assert.equal(usageLedgerHistoryPage(ledger, position, 1)[0].timestamp, 101)
  assert.equal(usageLedgerTotals(ledger).inputTokens, 11300)
  assert.equal(usageLedgerTotals(ledger).costUsd, 56.75)
  assert.equal(usageLedgerTotals(ledger).unknownRequests, 0)
  assert.equal(usageLedgerTotals(ledger).unknownCostRequests, 0)
  assert.equal(usageLedgerTotals(oldSnapshot).unknownRequests, 1)
  assert.deepEqual(usageLedgerHistoryPage(ledger, 113, 25), [])
})
