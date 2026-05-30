import type { WorkspaceWriteLease } from '@velaros/core/types'

/**
 * Team 写租约协调器。
 *
 * 多个 worker 可能并行运行；workspace 代码写入由 workspace kernel
 * 按文件排队，这里只保留 system/browser 等非文件事务范围的粗粒度租约。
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
    if (scope === 'workspace') {
      // 工作区代码写入由共享内核的单文件队列协调。
      // 如果这里保留粗粒度工作者租约，会串行化无关文件，
      // 也会让真正持有编辑的工作者看不到过期快照冲突。
      return action()
    }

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
    if (!workspaceRoot || !scope) {
      return null
    }

    return toNullable(this.leases.get(`${workspaceRoot}::${scope}`))
  }
}

export { WriteLeaseCoordinator }
export { WriteLeaseCoordinator as TeamWriteLeaseCoordinator }
