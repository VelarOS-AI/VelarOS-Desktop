import { existsSync, readFileSync } from 'node:fs'

import { writeJsonFileAtomicallySync } from '@velaros/core/utils/FilePersistence'
import type { PreparedTransaction } from '@velaros/workspace'

import type { SystemFileChangePreviewResult } from '@shared/types'

const log = Log.tag('WorkspaceTransactionPreviewCache')

/**
 * 内存中的已准备或已应用工作区事务索引。
 *
 * 渲染层通过事务标识查询差异预览或调用回滚、重放接口。该缓存独立于
 * 工作区领域服务存在，便于内核注册表在内核钩子里
 * 直接登记事务，不再依赖领域服务路径里的缓存事务调用。
 *
 * 一个事务以“准备阶段拿到的路径、旧内容和新内容”作为快照入库；
 * 后续应用、回滚和恢复仅刷新回滚标记。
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

interface StoredTransactionPreviewEntry extends TransactionPreviewEntry {
  transactionId: string
}

interface StoredTransactionPreviewCache {
  version: 1
  savedAt: number
  entries: StoredTransactionPreviewEntry[]
}

function readStoredPreview(value: any): Nullable<SystemFileChangePreviewResult> {
  if (!isPlainObject(value)) {
    return null
  }

  const changeId = value['changeId']
  const rootPath = value['rootPath']
  const path = value['path']
  const created = value['created']
  const rolledBack = value['rolledBack']
  const beforeContent = value['beforeContent']
  const afterContent = value['afterContent']

  if (
    !isString(changeId) ||
    !isString(path) ||
    !isBoolean(created) ||
    !isBoolean(rolledBack) ||
    !isString(beforeContent) ||
    !isString(afterContent)
  ) {
    return null
  }

  return {
    changeId,
    rootPath: optionalWhen(isString, rootPath),
    path,
    created,
    rolledBack,
    revertAvailable: false,
    beforeContent,
    afterContent,
  }
}

function readStoredEntry(value: any): Nullable<StoredTransactionPreviewEntry> {
  if (!isPlainObject(value)) {
    return null
  }

  const transactionId = value['transactionId']
  const rootPath = value['rootPath']
  const sessionId = value['sessionId']
  const preview = readStoredPreview(value['preview'])

  if (!isString(transactionId) || !isString(rootPath) || !preview) {
    return null
  }

  return {
    transactionId,
    rootPath,
    sessionId: isString(sessionId) ? sessionId : null,
    preview: {
      ...preview,
      rootPath: preview.rootPath ?? rootPath,
    },
  }
}

class WorkspaceTransactionPreviewCache {
  /**
   * 最多缓存的事务数量；达到后按插入顺序淘汰最早的。
   * 因为 Map 的迭代顺序就是插入顺序，所以无需额外的 LRU 结构。
   */
  private static readonly LIMIT = 1000
  private readonly cache = new Map<string, TransactionPreviewEntry>()

  public constructor(private readonly persistencePath?: LooseOptional<string>) {
    this.loadPersistedEntries()
  }

  /**
   * 在准备编辑之后调用。每个事务只看第一份补丁，
   * 与既有界面渲染保持一致；多文件事务保留事务标识作为入口供未来扩展。
   *
   * 同一事务标识重复调用直接跳过：如果直接写入，映射会把键重排到末尾，
   * 在容量上限时反而把其它真正较旧的事务挤出去；同时也会丢掉之前记录的应用或回滚状态。
   */
  public recordPrepared(
    rootPath: string,
    tx: PreparedTransaction,
    sessionId: Nullable<string> = null
  ): void {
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
        created: !isPresent(firstPatch.oldContent),
        rolledBack: false,
        revertAvailable: true,
        beforeContent: firstPatch.oldContent ?? '',
        afterContent: firstPatch.newContent ?? '',
      },
    })
    this.persist()
  }

  /** Apply 不改变 diff，只是把 rolledBack 重置为 false（应用了 ⇒ 未回退）。 */
  public markApplied(transactionId: string): void {
    const entry = this.cache.get(transactionId)
    if (!entry) {
      return
    }
    entry.preview = { ...entry.preview, rolledBack: false }
    this.persist()
  }

  public markRolledBack(transactionId: string): void {
    const entry = this.cache.get(transactionId)
    if (!entry) {
      return
    }
    entry.preview = { ...entry.preview, rolledBack: true }
    this.persist()
  }

  public get(transactionId: string): TransactionPreviewEntry | undefined {
    return this.cache.get(transactionId)
  }

  private evictOldestIfNeeded(): void {
    while (this.cache.size >= WorkspaceTransactionPreviewCache.LIMIT) {
      const firstKey = this.cache.keys().next().value
      if (!isPresent(firstKey)) {
        return
      }
      this.cache.delete(firstKey)
    }
  }

  private loadPersistedEntries(): void {
    if (!this.persistencePath || !existsSync(this.persistencePath)) {
      return
    }

    try {
      const parsed = JSON.parse(
        readFileSync(this.persistencePath, 'utf-8')
      ) as Partial<StoredTransactionPreviewCache>
      if (parsed.version !== 1 || !isArray(parsed.entries)) {
        return
      }

      const entries = parsed.entries.map(readStoredEntry).filter(isPresent)
      const retainedEntries = entries.slice(-WorkspaceTransactionPreviewCache.LIMIT)

      retainedEntries.forEach(({ transactionId, ...entry }) => {
        this.cache.set(transactionId, entry)
      })
    } catch (error) {
      log.warn('加载文件变更快照缓存失败', { error })
    }
  }

  private persist(): void {
    if (!this.persistencePath) {
      return
    }

    try {
      writeJsonFileAtomicallySync(this.persistencePath, {
        version: 1,
        savedAt: Date.now(),
        entries: [...this.cache.entries()].map(
          ([transactionId, entry]): StoredTransactionPreviewEntry => ({
            transactionId,
            rootPath: entry.rootPath,
            sessionId: entry.sessionId,
            preview: entry.preview,
          })
        ),
      } satisfies StoredTransactionPreviewCache)
    } catch (error) {
      log.warn('保存文件变更快照缓存失败', { error })
    }
  }
}

export { WorkspaceTransactionPreviewCache }
export type { TransactionPreviewEntry }
