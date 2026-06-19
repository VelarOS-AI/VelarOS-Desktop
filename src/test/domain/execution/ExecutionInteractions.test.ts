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
  SourceSessionGuard,
} from '@velaros/agent-runtime'

import { ExecutionInteractionFacade } from '../../../main/execution/domain/ExecutionInteractionFacade'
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

test('ExecutionInteractions rejects overlapping input while a confirmation is pending', async () => {
  setTestLogger()
  const records = createRecords()
  const execution = records.createExecution({
    sourceSessionId: 'session-overlapping-input',
    messages: [{ role: 'user', content: '需要确认后追问' }],
  })
  const interactions = new ExecutionInteractions(
    records,
    () => undefined,
    () => undefined
  )
  const confirmation = interactions.awaitConfirmationDecision(
    execution.id,
    'first confirmation',
    undefined,
    { rejectTerminatesExecution: false }
  )
  const input = interactions.awaitUserInput(execution.id, 'second input')

  await assert.rejects(
    input,
    (error) =>
      error instanceof Error &&
      Reflect.get(error, 'code') === 'EXECUTION_INTERACTION_PENDING' &&
      Reflect.get(error, 'context')?.currentKind === 'confirmation' &&
      Reflect.get(error, 'context')?.nextKind === 'input'
  )
  assert.equal(
    records.getExecution(execution.id).awaitingConfirmation?.message,
    'first confirmation'
  )
  assert.equal(records.getExecution(execution.id).awaitingInput, null)

  interactions.resolveConfirmation(execution.id, true, 'approved')
  assert.deepEqual(await confirmation, { approved: true, message: 'approved' })
})

test('ExecutionInteractions rejects overlapping confirmation while input is pending', async () => {
  setTestLogger()
  const records = createRecords()
  const execution = records.createExecution({
    sourceSessionId: 'session-overlapping-confirm-after-input',
    messages: [{ role: 'user', content: '需要追问后确认' }],
  })
  const interactions = new ExecutionInteractions(
    records,
    () => undefined,
    () => undefined
  )
  records.transition(execution.id, 'running')
  const input = interactions.awaitUserInput(execution.id, 'first input')
  const confirmation = interactions.awaitConfirmationDecision(
    execution.id,
    'second confirmation',
    undefined,
    { rejectTerminatesExecution: false }
  )

  await assert.rejects(
    confirmation,
    (error) =>
      error instanceof Error &&
      Reflect.get(error, 'code') === 'EXECUTION_INTERACTION_PENDING' &&
      Reflect.get(error, 'context')?.currentKind === 'input' &&
      Reflect.get(error, 'context')?.nextKind === 'confirmation'
  )
  assert.equal(records.getExecution(execution.id).awaitingInput?.question, 'first input')
  assert.equal(records.getExecution(execution.id).awaitingConfirmation, null)

  interactions.provideInput(execution.id, 'answer')
  assert.equal(await input, 'answer')
})

test('ExecutionInteractionFacade exposes pending confirmation payload by source session', async () => {
  setTestLogger()
  const store = new ExecutionStore()
  const records = createRecords(store)
  const guard = new SourceSessionGuard()
  const interactions = new ExecutionInteractions(
    records,
    () => undefined,
    () => undefined
  )
  const facade = new ExecutionInteractionFacade(interactions, records, guard, store)
  const execution = records.createExecution({
    sourceSessionId: 'session-pending-snapshot',
    messages: [{ role: 'user', content: '需要确认' }],
  })
  const decision = interactions.awaitConfirmationDecision(
    execution.id,
    'Approve snapshot?',
    undefined,
    {
      rejectTerminatesExecution: false,
      userActionCards: [
        {
          id: 'card-snapshot',
          title: 'Snapshot card',
          description: 'Snapshot card description',
          tone: 'warning',
          icon: 'warning',
          blocking: true,
          actions: [{ kind: 'acknowledge', label: 'Approve' }],
          createdAt: 20,
        },
      ],
    }
  )

  assert.deepEqual(
    facade.getPendingInteractionForSourceSession('session-pending-snapshot', 'confirmation'),
    {
      kind: 'confirmation',
      executionId: execution.id,
      message: 'Approve snapshot?',
      userActionCards: [
        {
          id: 'card-snapshot',
          title: 'Snapshot card',
          description: 'Snapshot card description',
          tone: 'warning',
          icon: 'warning',
          blocking: true,
          actions: [{ kind: 'acknowledge', label: 'Approve' }],
          createdAt: 20,
        },
      ],
    }
  )

  interactions.resolveConfirmation(execution.id, true, 'approved')
  await decision
})
