/**
 * @test-meta
 * title: 团队写入租约协调器
 * summary: 服务 · 团队：验证团队写入租约协调器的核心行为与回归场景。
 * area: services
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WriteLeaseCoordinator } from '@velaros/agent-runtime'

test('WriteLeaseCoordinator clears queued lease state after scoped work completes', async () => {
  const coordinator = new WriteLeaseCoordinator()
  const leaseRoot = '/repo/frontend'
  const leaseScope = 'system'

  await coordinator.runWithLease(leaseRoot, leaseScope, 'task-1', async () => {
    const lease = coordinator.getLease(leaseRoot, leaseScope)
    assert.equal(lease?.scope, leaseScope)
    assert.equal(lease?.holderTaskId, 'task-1')
    assert.equal(typeof lease?.acquiredAt, 'number')
  })

  assert.equal(coordinator.getLease(leaseRoot, leaseScope), null)
  assert.equal(((coordinator as any).queues as Map<string, Promise<void>>).size, 0)
})

test('WriteLeaseCoordinator lets workspace writes rely on kernel file locks', async () => {
  const coordinator = new WriteLeaseCoordinator()
  let ran = false

  await coordinator.runWithLease('/repo/frontend', 'workspace', 'task-1', async () => {
    ran = true
    assert.equal(coordinator.getLease('/repo/frontend', 'workspace'), null)
  })

  assert.equal(ran, true)
  assert.equal(((coordinator as any).queues as Map<string, Promise<void>>).size, 0)
})
