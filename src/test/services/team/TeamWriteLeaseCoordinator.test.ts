import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { TeamWriteLeaseCoordinator } from '../../../main/services/team/TeamWriteLeaseCoordinator'

test('TeamWriteLeaseCoordinator clears queued lease state after scoped work completes', async () => {
  const coordinator = new TeamWriteLeaseCoordinator()
  const leaseRoot = '/repo/frontend'
  const leaseScope = 'workspace'

  await coordinator.runWithLease(leaseRoot, leaseScope, 'task-1', async () => {
    const lease = coordinator.getLease(leaseRoot, leaseScope)
    assert.equal(lease?.scope, leaseScope)
    assert.equal(lease?.holderTaskId, 'task-1')
    assert.equal(typeof lease?.acquiredAt, 'number')
  })

  assert.equal(coordinator.getLease(leaseRoot, leaseScope), null)
  assert.equal((Reflect.get(coordinator, 'queues') as Map<string, Promise<void>>).size, 0)
})
