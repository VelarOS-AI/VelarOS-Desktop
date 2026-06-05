/**
 * @test-meta
 * title: 执行交互协调器
 * summary: 领域 · 执行：验证用户确认/输入等待的并发保护。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  ExecutionInteractions,
  ExecutionRecords,
  ExecutionRoutingCoordinator,
  ExecutionStateMachine,
  ExecutionStore,
} from '@velaros/agent-runtime'

import { WorkspaceRootService } from '../../../main/workspace/domain/Roots'

function setTestLogger(): void {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
      caught: () => undefined,
    }),
  })
}

function createRecords(store = new ExecutionStore()): ExecutionRecords {
  return new ExecutionRecords(
    store,
    new ExecutionStateMachine(),
    new WorkspaceRootService(),
    new ExecutionRoutingCoordinator()
  )
}

test('ExecutionInteractions rejects overlapping confirmations without replacing the pending resolver', async () => {
  setTestLogger()
  const records = createRecords()
  const execution = records.createExecution({
    sourceSessionId: 'session-overlapping-confirmation',
    messages: [{ role: 'user', content: '需要连续确认' }],
  })
  const interactions = new ExecutionInteractions(
    records,
    () => undefined,
    () => undefined
  )
  const first = interactions.awaitConfirmationDecision(execution.id, 'first confirmation', undefined, {
    rejectTerminatesExecution: false,
  })
  const secondAbort = new AbortController()
  const second = interactions.awaitConfirmationDecision(
    execution.id,
    'second confirmation',
    secondAbort.signal,
    { rejectTerminatesExecution: false }
  )
  secondAbort.abort()

  await assert.rejects(
    second,
    (error) =>
      error instanceof Error &&
      Reflect.get(error, 'code') === 'EXECUTION_INTERACTION_PENDING'
  )
  assert.equal(
    records.getExecution(execution.id).awaitingConfirmation?.message,
    'first confirmation'
  )

  interactions.resolveConfirmation(execution.id, true, 'approved')
  assert.deepEqual(await first, { approved: true, message: 'approved' })
})
