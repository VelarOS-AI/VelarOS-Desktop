/**
 * @test-meta
 * title: 执行存储
 * summary: 领域 · 执行：验证执行存储的核心行为与回归场景。
 * area: domain
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile,rm } from 'node:fs/promises'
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
