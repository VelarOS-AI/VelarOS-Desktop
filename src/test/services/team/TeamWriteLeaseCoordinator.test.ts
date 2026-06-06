/**
 * @test-meta
 * title: 团队写入租约协调器
 * summary: 服务 · 团队：验证团队写入租约协调器的核心行为与回归场景。
 * area: services
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WriteLeaseCoordinator } from '@velaros/agent-runtime'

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

test('WriteLeaseCoordinator serializes workspace-scope writes for cross-file invariants', async () => {
  const coordinator = new WriteLeaseCoordinator()
  const firstEntered = createDeferred()
  const releaseFirst = createDeferred()
  let secondRan = false

  const first = coordinator.runWithLease('/repo/frontend', 'workspace', 'task-1', async () => {
    assert.equal(coordinator.getLease('/repo/frontend', 'workspace')?.holderTaskId, 'task-1')
    firstEntered.resolve()
    await releaseFirst.promise
  })
  await firstEntered.promise

  const second = coordinator.runWithLease('/repo/frontend', 'workspace', 'task-2', async () => {
    secondRan = true
    assert.equal(coordinator.getLease('/repo/frontend', 'workspace')?.holderTaskId, 'task-2')
  })
  await Promise.resolve()

  assert.equal(secondRan, false)

  releaseFirst.resolve()
  await Promise.all([first, second])

  assert.equal(secondRan, true)
  assert.equal(coordinator.getLease('/repo/frontend', 'workspace'), null)
  assert.equal(((coordinator as any).queues as Map<string, Promise<void>>).size, 0)
})
