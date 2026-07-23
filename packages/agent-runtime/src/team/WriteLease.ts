import { toNullable } from '@velaros/core'
import type { WorkspaceWriteLease } from '@velaros/core/types'

/**
 * Team 写租约协调器。
 *
 * 多个 worker 可能并行运行；租约按 workspaceRoot/scope 串行化写入范围。
 * workspace kernel 的单文件队列只能保护单文件写入顺序，不能表达跨文件事务约束；
 * 因此 workspace scope 也需要在团队层保留粗粒度租约。
 */
class WriteLeaseCoordinator {
  /** leaseKey -> 当前队列尾 Promise。 */
  private readonly queues = new Map<string, Promise<void>>()
  /** leaseKey -> 当前持有者信息。 */
  private readonly leases = new Map<string, WorkspaceWriteLease>()

  /** 在指定 workspaceRoot/scope 的写租约下运行 action。 */
  public async runWithLease<T>(
    workspaceRoot: Nullable<string>,
    scope: Nullable<string>,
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
  public getLease(workspaceRoot: Nullable<string>, scope: Nullable<string>): Nullable<WorkspaceWriteLease> {
    if (!workspaceRoot || !scope) return null

    return toNullable(this.leases.get(`${workspaceRoot}::${scope}`))
  }
}

export { WriteLeaseCoordinator }
export { WriteLeaseCoordinator as TeamWriteLeaseCoordinator }
