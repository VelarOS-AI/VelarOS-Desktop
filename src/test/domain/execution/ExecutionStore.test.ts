/**
 * @test-meta
 * title: 执行存储
 * summary: 领域 · 执行：验证执行存储的核心行为与回归场景。
 * area: domain
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { ExecutionStore } from '@velaros/agent-runtime'
import { AppError } from '@velaros/core/error'

import type { ExecutionRecord } from '../../../shared/types'

type Deferred<T = void> = {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: Deferred<T>['resolve']
  let reject!: Deferred<T>['reject']
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve
    reject = promiseReject
  })
  return { promise, resolve, reject }
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 1000
): Promise<void> {
  const startedAt = Date.now()
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error('condition was not met before timeout')
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 5))
  }
}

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

function createExecutionRecordForRetention(input: {
  id: string
  status: ExecutionRecord['status']
  updatedAt: number
}): ExecutionRecord {
  const terminal = isTerminalExecutionStatus(input.status)
  const base = createExecutionRecord()

  return {
    ...base,
    id: input.id,
    sourceSessionId: 'session-retention',
    status: input.status,
    createdAt: input.updatedAt - 100,
    updatedAt: input.updatedAt,
    awaitingConfirmation:
      input.status === 'awaiting_confirmation'
        ? {
            message: '确认继续？',
            askedAt: input.updatedAt - 10,
          }
        : null,
    awaitingInput:
      input.status === 'awaiting_input'
        ? {
            question: '需要补充输入？',
            askedAt: input.updatedAt - 10,
          }
        : null,
    error: input.status === 'failed' || input.status === 'aborted' ? '执行已结束' : null,
    tasks: base.tasks.map((task) => ({
      ...task,
      status: input.status,
      updatedAt: input.updatedAt,
      startedAt: input.status === 'pending' ? null : input.updatedAt - 50,
      completedAt: terminal ? input.updatedAt : null,
      result: input.status === 'completed' ? '执行完成' : null,
      error: input.status === 'failed' || input.status === 'aborted' ? '执行已结束' : null,
      executionPlan: task.executionPlan.map((step) => ({
        ...step,
        status: terminal
          ? input.status === 'completed'
            ? 'completed'
            : 'failed'
          : input.status === 'pending'
            ? 'pending'
            : 'running',
        updatedAt: input.updatedAt,
      })),
    })),
    events: [],
  }
}

function isTerminalExecutionStatus(status: ExecutionRecord['status']): boolean {
  return status === 'aborted' || status === 'completed' || status === 'failed'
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

test('ExecutionStore serializes overlapping persist flushes', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-execution-store-'))
  const persistencePath = join(rootDir, 'execution-records.json')

  try {
    const store = new ExecutionStore({
      persist: true,
      persistencePath,
      recoverInterruptedExecutions: false,
      now: () => 1000,
    })
    ;(store as any).persistThrottleMs = 1

    const firstEntered = createDeferred()
    const releaseFirst = createDeferred()
    let activePersists = 0
    let maxActivePersists = 0
    let persistCount = 0
    const originalPersistExecutions = (store as any).persistExecutions.bind(store)

    ;(store as any).persistExecutions = async () => {
      activePersists += 1
      maxActivePersists = Math.max(maxActivePersists, activePersists)
      persistCount += 1
      if (persistCount === 1) {
        firstEntered.resolve()
        await releaseFirst.promise
      }
      try {
        return await originalPersistExecutions()
      } finally {
        activePersists -= 1
      }
    }

    store.save(createExecutionRecord())
    await firstEntered.promise

    store.save({
      ...createExecutionRecord(),
      id: 'execution-newer',
      updatedAt: 2000,
    })
    await new Promise<void>((resolve) => setTimeout(resolve, 20))

    assert.equal(maxActivePersists, 1)

    releaseFirst.resolve()
    await waitForCondition(() => persistCount >= 2)
    await store.disposeAsync()
    assert.equal(maxActivePersists, 1)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ExecutionStore prunes oldest terminal records while keeping non-terminal records and persisted output bounded', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-execution-store-'))
  const persistencePath = join(rootDir, 'execution-records.json')

  try {
    const store = new ExecutionStore({
      persist: true,
      persistencePath,
      recoverInterruptedExecutions: false,
      recordRetentionLimit: 2,
      now: () => 5000,
    })

    for (const execution of [
      createExecutionRecordForRetention({
        id: 'terminal-oldest',
        status: 'completed',
        updatedAt: 1000,
      }),
      createExecutionRecordForRetention({
        id: 'terminal-middle',
        status: 'failed',
        updatedAt: 2000,
      }),
      createExecutionRecordForRetention({
        id: 'active-running',
        status: 'running',
        updatedAt: 2500,
      }),
      createExecutionRecordForRetention({
        id: 'active-awaiting-confirmation',
        status: 'awaiting_confirmation',
        updatedAt: 2600,
      }),
      createExecutionRecordForRetention({
        id: 'active-awaiting-input',
        status: 'awaiting_input',
        updatedAt: 2700,
      }),
      createExecutionRecordForRetention({
        id: 'terminal-newest',
        status: 'aborted',
        updatedAt: 3000,
      }),
    ]) {
      store.save(execution)
    }

    assert.equal(store.get('terminal-oldest'), null)
    assert.equal(store.require('terminal-middle').status, 'failed')
    assert.equal(store.require('terminal-newest').status, 'aborted')
    assert.equal(store.require('active-running').status, 'running')
    assert.equal(store.require('active-awaiting-confirmation').status, 'awaiting_confirmation')
    assert.equal(store.require('active-awaiting-input').status, 'awaiting_input')

    await store.disposeAsync()

    const persisted = JSON.parse(await readFile(persistencePath, 'utf-8')) as {
      executions: ExecutionRecord[]
    }
    assert.deepEqual(
      persisted.executions.map((execution) => execution.id).sort(),
      [
        'active-awaiting-confirmation',
        'active-awaiting-input',
        'active-running',
        'terminal-middle',
        'terminal-newest',
      ]
    )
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

test('ExecutionStore quarantines unreadable persisted JSON before continuing', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-execution-store-'))
  const persistencePath = join(rootDir, 'execution-records.json')

  try {
    await writeFile(persistencePath, '{not valid json', 'utf-8')

    const store = new ExecutionStore({
      persist: true,
      persistencePath,
      recoverInterruptedExecutions: false,
      now: () => 1_700,
    })

    assert.equal(store.get('execution-persisted'), null)
    const files = await readdir(rootDir)
    const corruptFile = files.find((file) =>
      file.startsWith('execution-records.json.corrupt-')
    )
    assert.ok(corruptFile)
    assert.equal(await readFile(join(rootDir, corruptFile), 'utf-8'), '{not valid json')
    assert.equal(files.includes('execution-records.json'), false)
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

test('ExecutionStore throws a structured not found error for missing executions', () => {
  const store = new ExecutionStore()

  assert.throws(
    () => store.require('missing-execution'),
    (error) =>
      error instanceof AppError &&
      error.code === 'NOT_FOUND' &&
      /Execution not found/.test(error.message) &&
      error.message.includes('missing-execution')
  )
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
    (error) =>
      error instanceof AppError &&
      error.code === 'INVARIANT' &&
      /Execution task not found/.test(error.message) &&
      error.message.includes('execution-persisted') &&
      error.message.includes('missing-task')
  )
})

test('ExecutionStore throws a diagnostic invariant when debug payload current task is missing', () => {
  const store = new ExecutionStore()
  const execution = createExecutionRecord()
  store.save({
    ...execution,
    currentTaskId: 'missing-task',
  })
  store.setDebugListener(execution.id, () => undefined)

  assert.throws(
    () => store.emitDebug(execution.id),
    (error) =>
      error instanceof AppError &&
      error.code === 'INVARIANT' &&
      /Execution current task not found/.test(error.message) &&
      error.message.includes(execution.id) &&
      error.message.includes('missing-task')
  )
})
