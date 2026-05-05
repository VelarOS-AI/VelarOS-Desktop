import type { WorkspaceWriteLease } from '@shared/types'

class TeamWriteLeaseCoordinator {
  private readonly queues = new Map<string, Promise<void>>()
  private readonly leases = new Map<string, WorkspaceWriteLease>()

  async runWithLease<T>(
    workspaceRoot: string | null,
    scope: string | null,
    holderTaskId: string,
    action: () => Promise<T>
  ): Promise<T> {
    if (!workspaceRoot || !scope) {
      return action()
    }

    const leaseKey = `${workspaceRoot}::${scope}`
    const previous = this.queues.get(leaseKey) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolve) => {
      release = resolve
    })
    const queued = previous.then(() => current)
    this.queues.set(leaseKey, queued)

    await previous
    this.leases.set(leaseKey, {
      scope,
      holderTaskId,
      acquiredAt: Date.now(),
    })

    try {
      return await action()
    } finally {
      this.leases.delete(leaseKey)
      release()
      if (this.queues.get(leaseKey) === queued) {
        this.queues.delete(leaseKey)
      }
    }
  }

  getLease(workspaceRoot: string | null, scope: string | null): WorkspaceWriteLease | null {
    if (!workspaceRoot || !scope) {
      return null
    }

    return this.leases.get(`${workspaceRoot}::${scope}`) ?? null
  }
}

export { TeamWriteLeaseCoordinator }
