/**
 * @test-meta
 * title: 执行存储
 * summary: 领域 · 执行：验证执行存储的核心行为与回归场景。
 * area: domain
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { ExecutionStore } from '@velaros/agent-runtime'

import type { ExecutionRecord } from '../../../shared/types'

function createExecutionRecord(): ExecutionRecord {
  return {
    id: 'execution-persisted',
    sourceSessionId: 'session-persisted',
    status: 'awaiting_confirmation',
    summary: '需要确认的任务',
    workspaceRoot: '/repo',
    createdAt: 900,
    updatedAt: 950,
    roleId: 'coder',
    roleLabel: 'Coder',
    roleDescription: 'Codes',
    awaitingConfirmation: {
      message: '确认继续？',
      askedAt: 940,
    },
    awaitingInput: null,
    error: null,
    currentTaskId: 'task-root',
    tasks: [
      {
        id: 'task-root',
        kind: 'root',
        title: '主执行',
        instruction: '需要确认的任务',
        roleId: 'coder',
        workflowType: 'coding-task',
        expectedOutput: 'implementation',
        delegatedByRoleId: null,
        delegation: null,
        suggestedNextRoles: [],
        executionPlan: [
          {
            id: 'step-running',
            title: '等待确认',
            roleId: 'coder',
            objective: '等待确认后继续。',
            kind: 'implement',
            mode: 'self',
            required: true,
            dependsOn: [],
            actionable: true,
            status: 'running',
            taskId: null,
            updatedAt: 950,
          },
        ],
        recommendedAction: null,
        linkedPlanStepId: null,
        parentTaskId: null,
        status: 'awaiting_confirmation',
        createdAt: 900,
        updatedAt: 950,
        startedAt: 920,
        completedAt: null,
        result: null,
        error: null,
      },
    ],
    events: [],
  }
}

function createExecutionEvent(index: number): ExecutionRecord['events'][number] {
  return {
    id: `event-${index}`,
    executionId: 'execution-persisted',
    kind: 'turn-context-captured',
    severity: 'info',
    title: `事件 ${index}`,
    message: `event-${index}`,
    timestamp: 1000 + index,
    taskId: 'task-root',
    planStepId: null,
    payload: { index },
  }
}

test('ExecutionStore persists records and recovers unfinished executions as aborted', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-execution-store-'))
  const persistencePath = join(rootDir, 'execution-records.json')

  try {
    const firstStore = new ExecutionStore({
      persist: true,
      persistencePath,
      recoverInterruptedExecutions: false,
      now: () => 1000,
    })
    firstStore.save(createExecutionRecord())
    await firstStore.disposeAsync()

    const recoveredStore = new ExecutionStore({
      persist: true,
      persistencePath,
      now: () => 2000,
    })
    const recovered = recoveredStore.require('execution-persisted')

    assert.equal(recovered.status, 'aborted')
    assert.equal(recovered.awaitingConfirmation, null)
    assert.equal(recovered.awaitingInput, null)
    assert.match(recovered.error ?? '', /中断/)
    assert.equal(recovered.tasks[0]?.status, 'aborted')
    assert.equal(recovered.tasks[0]?.completedAt, 2000)
    assert.equal(recovered.tasks[0]?.executionPlan[0]?.status, 'failed')
    assert.equal(
      recovered.events.some(
        (event) =>
          event.kind === 'execution-status-changed' &&
          event.payload.previousStatus === 'awaiting_confirmation' &&
          event.payload.status === 'aborted'
      ),
      true
    )
    await recoveredStore.disposeAsync()

    const persisted = JSON.parse(await readFile(persistencePath, 'utf-8')) as {
      executions: ExecutionRecord[]
    }
    assert.equal(persisted.executions[0]?.status, 'aborted')

    const eventCount = recovered.events.length
    const thirdStore = new ExecutionStore({
      persist: true,
      persistencePath,
      now: () => 3000,
    })
    assert.equal(thirdStore.require('execution-persisted').events.length, eventCount)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ExecutionStore keeps only newest events when event retention limit is exceeded', () => {
  const store = new ExecutionStore({
    eventRetentionLimit: 3,
    now: () => 1000,
  })
  store.save(createExecutionRecord())

  for (let index = 1; index <= 5; index += 1) {
    store.appendEvent('execution-persisted', {
      kind: 'turn-context-captured',
      severity: 'info',
      title: `事件 ${index}`,
      message: `event-${index}`,
      taskId: 'task-root',
      planStepId: null,
      payload: { index },
      timestamp: 1000 + index,
    })
  }

  assert.deepEqual(
    store.require('execution-persisted').events.map((event) => event.message),
    ['event-3', 'event-4', 'event-5']
  )
})

test('ExecutionStore trims persisted events on load', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-execution-store-'))
  const persistencePath = join(rootDir, 'execution-records.json')

  try {
    const execution = {
      ...createExecutionRecord(),
      status: 'completed' as const,
      events: [1, 2, 3, 4, 5].map((index) => createExecutionEvent(index)),
    }
    await writeFile(
      persistencePath,
      `${JSON.stringify({
        version: 1,
        savedAt: 1500,
        executions: [execution],
      })}\n`,
      'utf-8'
    )

    const store = new ExecutionStore({
      persist: true,
      persistencePath,
      eventRetentionLimit: 3,
      recoverInterruptedExecutions: false,
    })

    assert.deepEqual(
      store.require('execution-persisted').events.map((event) => event.message),
      ['event-3', 'event-4', 'event-5']
    )

    await store.disposeAsync()

    const persisted = JSON.parse(await readFile(persistencePath, 'utf-8')) as {
      executions: ExecutionRecord[]
    }
    assert.deepEqual(
      persisted.executions[0]?.events.map((event) => event.message),
      ['event-3', 'event-4', 'event-5']
    )
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ExecutionStore ignores persisted files with an unsupported schema version', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-execution-store-'))
  const persistencePath = join(rootDir, 'execution-records.json')

  try {
    await writeFile(
      persistencePath,
      `${JSON.stringify({
        version: 2,
        savedAt: 1500,
        executions: [createExecutionRecord()],
      })}\n`,
      'utf-8'
    )

    const store = new ExecutionStore({
      persist: true,
      persistencePath,
      recoverInterruptedExecutions: false,
    })

    assert.equal(store.get('execution-persisted'), null)
    await store.disposeAsync()
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ExecutionStore skips invalid persisted records while preserving valid ones', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-execution-store-'))
  const persistencePath = join(rootDir, 'execution-records.json')

  try {
    const valid = {
      ...createExecutionRecord(),
      id: 'execution-valid',
      currentTaskId: 'task-root',
    }
    const invalid = {
      ...createExecutionRecord(),
      id: 'execution-invalid',
      currentTaskId: 'missing-task',
    }

    await writeFile(
      persistencePath,
      `${JSON.stringify({
        version: 1,
        savedAt: 1500,
        executions: [invalid, valid],
      })}\n`,
      'utf-8'
    )

    const store = new ExecutionStore({
      persist: true,
      persistencePath,
      recoverInterruptedExecutions: false,
    })

    assert.equal(store.get('execution-invalid'), null)
    assert.equal(store.require('execution-valid').currentTaskId, 'task-root')
    await store.disposeAsync()
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ExecutionStore throws when updating a missing task', () => {
  const store = new ExecutionStore()
  store.save(createExecutionRecord())

  assert.throws(
    () =>
      store.updateTask('execution-persisted', 'missing-task', (task) => ({
        ...task,
        status: 'running',
      })),
    /Execution task not found/
  )
})
