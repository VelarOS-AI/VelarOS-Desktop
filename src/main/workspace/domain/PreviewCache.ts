import type { PreparedTransaction } from '@velaros/workspace'

import type { SystemFileChangePreviewResult } from '@shared/types'

/**
 * 内存中的已 prepare/apply 工作区事务索引。
 *
 * 渲染层通过 transactionId 查询 diff 预览或调用回滚/重放接口。该缓存独立于
 * WorkspaceDomainService 存在，便于 WorkspaceKernelRegistry 在内核 hook 里
 * 直接登记事务，不再依赖 domain service 路径里的 cacheTransaction 调用。
 *
 * 一个事务以「准备阶段拿到的 patch.path / patch.oldContent / patch.newContent」
 * 作为快照入库；后续 apply / rollback / restore 仅刷新 rolledBack 标记。
 */
interface TransactionPreviewEntry {
  rootPath: string
  /**
   * 该事务关联的 sessionId（如可获取）。rollback/preview/restore 在跨 session
   * 复用 changeId 时，会用它做归属性校验，避免误操作其他 session 的事务。
   * 兼容历史无 sessionId 注入路径，因此允许为 null。
   */
  sessionId: Nullable<string>
  preview: SystemFileChangePreviewResult
}

class WorkspaceTransactionPreviewCache {
  /**
   * 最多缓存的事务数量；达到后按插入顺序淘汰最早的。
   * 因为 Map 的迭代顺序就是插入顺序，所以无需额外的 LRU 结构。
   */
  private static readonly LIMIT = 200
  private readonly cache = new Map<string, TransactionPreviewEntry>()

  /**
   * 在 AfterPrepareEdit 时调用。每个 transaction 只看第一份 patch（与
   * 既有 UI 渲染保持一致；多文件事务保留 transactionId 作为入口供未来扩展）。
   *
   * 同一 transactionId 重复调用直接 no-op：如果直接 set，Map 会把 key 重排到末尾，
   * 在容量上限时反而把其它真正较旧的事务挤出去；同时也会丢掉之前 markApplied/
   * markRolledBack 留下的状态。
   */
  public recordPrepared(rootPath: string, tx: PreparedTransaction, sessionId: Nullable<string> = null): void {
    const firstPatch = tx.patches[0]
    if (!firstPatch) {
      return
    }

    if (this.cache.has(tx.transactionId)) {
      return
    }

    this.evictOldestIfNeeded()
    this.cache.set(tx.transactionId, {
      rootPath,
      sessionId,
      preview: {
        changeId: tx.transactionId,
        rootPath,
        path: firstPatch.path,
        // 与 WorkspaceDomainService.writeFile 保持一致：undefined ⇒ 新建文件。
        created: firstPatch.oldContent === undefined,
        rolledBack: false,
        beforeContent: firstPatch.oldContent ?? '',
        afterContent: firstPatch.newContent ?? '',
      },
    })
  }

  /** Apply 不改变 diff，只是把 rolledBack 重置为 false（应用了 ⇒ 未回退）。 */
  public markApplied(transactionId: string): void {
    const entry = this.cache.get(transactionId)
    if (!entry) {
      return
    }
    entry.preview = { ...entry.preview, rolledBack: false }
  }

  public markRolledBack(transactionId: string): void {
    const entry = this.cache.get(transactionId)
    if (!entry) {
      return
    }
    entry.preview = { ...entry.preview, rolledBack: true }
  }

  public get(transactionId: string): TransactionPreviewEntry | undefined {
    return this.cache.get(transactionId)
  }

  private evictOldestIfNeeded(): void {
    if (this.cache.size < WorkspaceTransactionPreviewCache.LIMIT) {
      return
    }
    const firstKey = this.cache.keys().next().value
    if (firstKey !== undefined) {
      this.cache.delete(firstKey)
    }
  }
}

export { WorkspaceTransactionPreviewCache }
export type { TransactionPreviewEntry }
