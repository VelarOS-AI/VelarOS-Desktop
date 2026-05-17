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
      // Workspace code writes are coordinated by the shared kernel's per-file queue.
      // Keeping a coarse worker lease here would serialize unrelated files and hide
      // stale-snapshot conflicts from the worker that owns the edit.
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

    return (<T,>(value: T) => (isPresent(value) ? value : null))(this.leases.get(`${workspaceRoot}::${scope}`))
  }
}

export { WriteLeaseCoordinator }
export { WriteLeaseCoordinator as TeamWriteLeaseCoordinator }
