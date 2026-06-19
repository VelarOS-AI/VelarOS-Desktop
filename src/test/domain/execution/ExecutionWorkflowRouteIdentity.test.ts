/**
 * @test-meta
 * title: 执行路由身份
 * summary: 领域 · 执行：确保任务路由只依赖独立身份对象，而不是完整 turn context debug payload。
 * area: domain
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ExecutionWorkflowRouteHelper } from '@velaros/agent-runtime'
import type { AgentTurnRouteIdentity } from '@velaros/core/types'

test('ExecutionWorkflowRouteHelper resolves task routing from route identity without debug context payload', () => {
  const routeHelper = new ExecutionWorkflowRouteHelper()
  const identity: AgentTurnRouteIdentity = {
    roleId: 'coder',
    workflowType: 'coding-task',
    expectedOutput: 'implementation',
  }

  const route = routeHelper.resolveFromRouteIdentity(identity)

  assert.equal(route.workflowType, 'coding-task')
  assert.equal(route.expectedOutput, 'implementation')
  assert.deepEqual(route.suggestedNextRoles, [])
  assert.equal(route.executionPlan.some((step) => step.kind === 'implement'), true)
})
