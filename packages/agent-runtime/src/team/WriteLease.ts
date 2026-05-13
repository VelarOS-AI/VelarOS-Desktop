import type { WorkspaceWriteLease } from '@velaros/core/types'

/**
 * Team 写租约协调器。
 *
 * 多个 worker 可能并行运行；同一 workspaceRoot + writeScope 的写操作必须串行，
 * 避免两个 mutate 节点同时改同一项目导致冲突。
 */
class WriteLeaseCoordinator {
  /** leaseKey -> 当前队列尾 Promise。 */
  private readonly queues = new Map<string, Promise<void>>()
  /** leaseKey -> 当前持有者信息。 */
  private readonly leases = new Map<string, WorkspaceWriteLease>()

  /** 在指定 workspaceRoot/scope 的写租约下运行 action。 */
  async runWithLease<T>(
    workspaceRoot: string | null,
    scope: string | null,
    holderTaskId: string,
    action: () => Promise<T>
  ): Promise<T> {
    if (!workspaceRoot || !scope) {
      // 没有写范围时不需要串行化。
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

    // 等待前一个同 key 写操作释放。
    await previous
    this.leases.set(leaseKey, {
      scope,
      holderTaskId,
      acquiredAt: Date.now(),
    })

    try {
      return await action()
    } finally {
      // 无论成功失败都释放租约并推进队列。
      this.leases.delete(leaseKey)
      release()
      if (this.queues.get(leaseKey) === queued) {
        this.queues.delete(leaseKey)
      }
    }
  }

  /** 读取当前租约持有者。 */
  getLease(workspaceRoot: string | null, scope: string | null): WorkspaceWriteLease | null {
    if (!workspaceRoot || !scope) {
      return null
    }

    return this.leases.get(`${workspaceRoot}::${scope}`) ?? null
  }
}

export { WriteLeaseCoordinator }
export { WriteLeaseCoordinator as TeamWriteLeaseCoordinator }
