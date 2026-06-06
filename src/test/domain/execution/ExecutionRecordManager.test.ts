/**
 * @test-meta
 * title: 执行记录管理器
 * summary: 领域 · 执行：验证执行记录管理器的核心行为与回归场景。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import {
  ExecutionRecords,
  ExecutionRoutingCoordinator,
  ExecutionStateMachine,
  ExecutionStore,
} from '@velaros/agent-runtime'
import { AppError } from '@velaros/core/error'

import { storagePathService } from '../../../main/storage/core/PathService'
import { WorkspaceRootService } from '../../../main/workspace/domain/Roots'
import type { StreamExecutionGraphPayload } from '../../../shared/types'

function setTestLogger(): void {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      caught: () => undefined,
    }),
  })
}

function createManager(store = new ExecutionStore()): ExecutionRecords {
  return new ExecutionRecords(
    store,
    new ExecutionStateMachine(),
    new WorkspaceRootService(),
    new ExecutionRoutingCoordinator(),
  )
}

test('ExecutionRecords updates the current task plan through the plan ledger API', async () => {
  setTestLogger()
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-execution-plan-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const manager = createManager()
    const execution = manager.createExecution({
      sourceSessionId: 'session-1',
      messages: [{ role: 'user', content: '检查 agent 架构' }],
    })
    assert.ok(execution.currentTaskId)
    manager.startTask(execution.id, execution.currentTaskId)

    const firstPlan = manager.updateCurrentPlan(execution.id, {
      explanation: '建立初始计划',
      plan: [
        { step: '检查架构', status: 'completed' },
        { step: '接入计划工具', status: 'in_progress' },
        { step: '补测试', status: 'pending' },
      ],
    })

    assert.equal(firstPlan.length, 3)
    assert.equal(firstPlan[0]?.status, 'completed')
    assert.equal(firstPlan[1]?.status, 'running')
    assert.equal(firstPlan[1]?.actionable, true)
    assert.equal(firstPlan[1]?.roleId, 'chat')
    assert.equal(firstPlan[1]?.kind, 'respond')

    const taskAfterFirstUpdate = manager.getExecution(execution.id).tasks[0]
    assert.equal(taskAfterFirstUpdate?.recommendedAction?.kind, 'self')
    assert.equal(taskAfterFirstUpdate?.recommendedAction?.planStepId, firstPlan[1]?.id)

    const secondPlan = manager.updateCurrentPlan(execution.id, {
      plan: [
        { step: '检查架构', status: 'completed' },
        { step: '补测试', status: 'in_progress' },
      ],
    })

    assert.equal(secondPlan.length, 2)
    assert.equal(secondPlan[0]?.id, firstPlan[0]?.id)
    assert.equal(secondPlan[1]?.id, firstPlan[2]?.id)
    assert.equal(secondPlan[1]?.status, 'running')
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ExecutionRecords asserts the current task exists before updating plan', () => {
  setTestLogger()
  const store = new ExecutionStore()
  const manager = createManager(store)
  const execution = manager.createExecution({
    sourceSessionId: 'session-missing-current-task',
    messages: [{ role: 'user', content: '更新计划' }],
  })
  store.save({
    ...execution,
    currentTaskId: 'missing-task',
  })

  assert.throws(
    () =>
      manager.updateCurrentPlan(execution.id, {
        plan: [{ step: '必须失败', status: 'pending' }],
      }),
    (error) =>
      error instanceof AppError &&
      error.code === 'INVARIANT' &&
      /Execution current task not found/.test(error.message) &&
      error.message.includes(execution.id) &&
      error.message.includes('missing-task')
  )
})

test('ExecutionRecords links delegated tasks back to plan steps', async () => {
  setTestLogger()
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-execution-plan-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const store = new ExecutionStore()
    const manager = createManager(store)
    const execution = manager.createExecution({
      sourceSessionId: 'session-2',
      messages: [{ role: 'user', content: '实现并验证' }],
    })
    let latestDebug: Nullable<StreamExecutionGraphPayload> = null
    store.setDebugListener(execution.id, (payload) => {
      latestDebug = payload
    })
    const requireDebug = (): StreamExecutionGraphPayload => {
      assert.ok(latestDebug)
      return latestDebug as StreamExecutionGraphPayload
    }
    const rootTaskId = execution.currentTaskId
    assert.ok(rootTaskId)
    manager.startTask(execution.id, rootTaskId)

    const plan = manager.updateCurrentPlan(execution.id, {
      explanation: '团队计划已生成',
      plan: [
        {
          id: 'discover',
          step: '理解代码上下文',
          objective: '定位相关文件和改动范围。',
          status: 'pending',
          roleId: 'operator',
          kind: 'prepare',
          mode: 'delegated',
          dependsOn: [],
        },
        {
          id: 'mutate',
          step: '实现修改',
          objective: '完成代码改动。',
          status: 'pending',
          roleId: 'coder',
          kind: 'implement',
          mode: 'delegated',
          dependsOn: ['discover'],
        },
      ],
    })

    assert.equal(plan[0]?.mode, 'delegated')
    assert.equal(plan[0]?.actionable, true)
    assert.equal(plan[1]?.actionable, false)
    assert.equal(manager.getExecution(execution.id).tasks[0]?.recommendedAction?.kind, 'delegate')
    assert.equal(requireDebug().planView?.taskId, rootTaskId)
    assert.equal(requireDebug().planView?.activeStepId, 'discover')
    assert.equal(requireDebug().planView?.summary.total, 2)
    assert.equal(
      requireDebug().events.some((event) => event.kind === 'plan-updated'),
      true,
    )

    const delegatedTask = manager.createTask(execution.id, {
      title: '理解代码上下文',
      instruction: '定位相关文件和改动范围。',
      roleId: 'operator',
      linkedPlanStepId: 'discover',
      parentTaskId: rootTaskId,
    })

    let rootPlan = manager.getExecution(execution.id).tasks[0]?.executionPlan ?? []
    assert.equal(rootPlan[0]?.status, 'delegated')
    assert.equal(rootPlan[0]?.taskId, delegatedTask.id)

    manager.startTask(execution.id, delegatedTask.id)
    rootPlan = manager.getExecution(execution.id).tasks[0]?.executionPlan ?? []
    assert.equal(rootPlan[0]?.status, 'running')
    assert.equal(rootPlan[0]?.taskId, delegatedTask.id)
    assert.equal(requireDebug().planView?.activeStepId, 'discover')
    assert.equal(requireDebug().planView?.steps[0]?.linkedTaskStatus, 'running')
    assert.equal(
      requireDebug().events.some((event) =>
        event.kind === 'task-status-changed'
        && event.taskId === delegatedTask.id
        && event.payload.status === 'running'
      ),
      true,
    )

    manager.completeTask(execution.id, delegatedTask.id, '上下文已收集')
    const latestExecution = manager.getExecution(execution.id)
    rootPlan = latestExecution.tasks[0]?.executionPlan ?? []
    assert.equal(latestExecution.currentTaskId, rootTaskId)
    assert.equal(rootPlan[0]?.status, 'completed')
    assert.equal(rootPlan[1]?.actionable, true)
    assert.equal(latestExecution.tasks[0]?.recommendedAction?.planStepId, 'mutate')
    assert.equal(requireDebug().planView?.activeStepId, 'mutate')
    assert.equal(requireDebug().planView?.steps[0]?.linkedTaskStatus, 'completed')
    assert.equal(
      requireDebug().events.some((event) =>
        event.kind === 'plan-step-updated'
        && event.planStepId === 'discover'
        && event.payload.status === 'completed'
      ),
      true,
    )
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})
