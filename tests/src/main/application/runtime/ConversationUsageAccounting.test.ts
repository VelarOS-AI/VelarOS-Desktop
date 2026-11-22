import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { StreamStatePayload } from '@velaros/ipc/protocol'

import type { ActTracePage, ActTraceQuery, ActTurnTrace } from '@velaros-ai/velaros/contracts'

import { ConversationUsageAccounting } from '../../../../../src/main/application/runtime/ConversationUsageAccounting'
import type { ConversationWorkspaceHandle } from '../../../../../src/main/domain/types/ConversationTypes'

function turn(index: number, known = true, model = 'main-model'): ActTurnTrace {
  return {
    sessionId: 'context',
    runId: 'context-run',
    turnId: `request-${index}`,
    turn: index,
    request: { sequence: index + 1, createdAt: '2026-10-01T01:02:03.000Z' },
    requestSummary: { model, modelTruncated: false },
    modelAccounting: {
      usage: {
        coverage: known ? 'known' : 'unknown',
        inputTokens: known ? index + 1 : null,
        outputTokens: known ? 2 : null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
      },
    },
  } as ActTurnTrace
}
function fixture(initial: ActTurnTrace[]) {
  const emitted: Array<Extract<StreamStatePayload, { kind: 'usage-telemetry' }>> = []
  const data = { rows: initial, activationId: 'first', reads: 0 }
  const handle: Pick<ConversationWorkspaceHandle, 'trace' | 'traceBranches'> = {
    traceBranches: async () => {
      data.reads++
      return [
        {
          sessionId: 'context',
          parentSessionId: 'main',
          rootSessionId: 'main',
          rootTaskId: 'task',
          kind: 'context',
          depth: 1,
          deadline: 1,
          status: 'closed',
          activationId: data.activationId,
        },
      ]
    },
    trace: async (query: ActTraceQuery = {}): Promise<ActTracePage> => {
      data.reads++
      assert.equal(query.sessionId, 'context')
      const rows = data.rows.filter((row) => row.request.sequence > (query.after ?? 0))
      const turns = rows.slice(0, query.limit)
      return {
        turns,
        nextAfter: turns.length < rows.length ? turns.at(-1)!.request.sequence : null,
      } as unknown as ActTracePage
    },
  }
  const accounting = new ConversationUsageAccounting(
    (value) => emitted.push(value),
    () => ({ model: 'main-model', provider: 'main-provider' })
  )
  return { data, handle, accounting, emitted }
}

void test('all auxiliary pages are delivered exactly once and preserve archived request time', async () => {
  const f = fixture(Array.from({ length: 70 }, (_, i) => turn(i)))
  await f.accounting.project(f.handle)
  assert.equal(f.emitted.length, 70)
  assert.equal(f.emitted[0]?.scope, 'auxiliary')
  assert.equal(f.emitted[0]?.timestamp, Date.parse('2026-10-01T01:02:03.000Z'))
  await f.accounting.project(f.handle)
  assert.equal(f.emitted.length, 70)
  assert.equal(f.data.reads, 5)
})

void test('closed branches retain unknown usage and accept late known corrections under the same request identity', async () => {
  const f = fixture([turn(0, false)])
  await f.accounting.project(f.handle)
  assert.equal(f.emitted[0]?.inputTokens, null)
  f.data.rows = [turn(0)]
  await f.accounting.project(f.handle, true)
  assert.equal(f.emitted.length, 2)
  assert.equal(f.emitted[1]?.requestId, f.emitted[0]?.requestId)
  assert.equal(f.emitted[1]?.coverage, 'known')
  assert.equal(f.emitted[1]?.inputTokens, 1)
})

void test('a resumed branch is scanned even when both observed states are closed', async () => {
  const f = fixture([turn(0)])
  await f.accounting.project(f.handle)
  f.data.activationId = 'resumed'
  f.data.rows.push(turn(1))
  await f.accounting.project(f.handle)
  assert.equal(f.emitted.length, 2)
})

void test('independent models retain their own identity without borrowing the main provider price', () => {
  const f = fixture([])
  f.accounting.record(turn(0, true, 'context-model'))
  f.accounting.record(turn(0, true, 'context-model'))
  assert.equal(f.emitted.length, 1)
  assert.equal(f.emitted[0]?.scope, 'chat')
  assert.equal(f.emitted[0]?.model, 'context-model')
  assert.equal(f.emitted[0]?.provider, undefined)
})

void test('historical auxiliary requests never borrow the provider selected by a later run', async () => {
  const f = fixture([turn(0)])
  await f.accounting.project(f.handle)
  assert.equal(f.emitted[0]?.provider, undefined)
  assert.equal(f.emitted[0]?.model, 'main-model')
})

void test('a truncated display model never replaces the actual accounting identity', () => {
  const f = fixture([])
  const base = turn(0, true, 'truncated-label'.repeat(40).slice(0, 512))
  const trace = { ...base, requestSummary: { ...base.requestSummary!, modelTruncated: true } }
  f.accounting.record(trace)
  assert.equal(f.emitted[0]?.model, 'main-model')
  assert.equal(f.emitted[0]?.provider, 'main-provider')
})
