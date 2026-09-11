import { existsSync, readFileSync } from 'node:fs'

import {
  isArray,
  isBoolean,
  isEmpty,
  isPlainObject,
  isPresent,
  isString,
  isTrue,
  Log,
  optionalWhen,
  trimmedStringOrEmpty,
} from '@velaros-ai/core'
import { writeJsonFileAtomicallySync } from '@velaros-ai/core/utils/FilePersistence'
import type { PreparedPatch, PreparedTransaction } from '@velaros-ai/project'

import type { DesktopProjectFileChangePreviewResult } from '@velaros/ipc'

const log = Log.tag('WorkspaceTransactionPreviewCache')

/**
 * 补丁是否在写入前不存在的路径上新建文件——与内核回滚删文件的判据同一条：新建类补丁且没有覆盖
 * 既有文件。不能用 oldContent 缺席来判断：新建文件的 oldContent 是空串，而覆盖二进制/超限文件的
 * create_file 取不到原文、oldContent 反而缺席，把它当新建会在回滚时删掉原文件。
 */
function createsMissingFile(patch: PreparedPatch): boolean {
  const op = patch.metadata?.op
  return (
    (op === 'create_file' || op === 'rename_file_create') &&
    !isTrue(patch.metadata?.replacesExisting)
  )
}

/**
 * 按路径回退要写回原文，所以只有拿得到原文（或本来就是新建、回退即删除）的文件才可回退。
 * 覆盖或删除二进制/超限文件时内核取不到原文，写回空串会把文件截空——与内核回滚前置预检同一条判据。
 */
function canRevertToOriginal(patch: PreparedPatch): boolean {
  return createsMissingFile(patch) || isString(patch.oldContent)
}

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
  /** 该事务关联的 sessionId；preview/rollback/restore 必须以它做归属性校验。 */
  sessionId: string
  preview: DesktopProjectFileChangePreviewResult
  previews: DesktopProjectFileChangePreviewResult[]
}

interface StoredTransactionPreviewEntry extends TransactionPreviewEntry {
  transactionId: string
}

interface StoredTransactionPreviewCache {
  version: 1
  savedAt: number
  entries: StoredTransactionPreviewEntry[]
}

function readStoredPreview(value: any): Nullable<DesktopProjectFileChangePreviewResult> {
  if (!isPlainObject(value)) return null

  const changeId = value['changeId']
  const rootPath = value['rootPath']
  const path = value['path']
  const created = value['created']
  const deleted = value['deleted']
  const rolledBack = value['rolledBack']
  const revertAvailable = value['revertAvailable']
  const beforeContent = value['beforeContent']
  const afterContent = value['afterContent']

  if (
    !isString(changeId) ||
    !isString(path) ||
    !isBoolean(created) ||
    !isBoolean(rolledBack) ||
    !isString(beforeContent) ||
    !isString(afterContent)
  )
    return null

  return {
    changeId,
    rootPath: optionalWhen(isString, rootPath),
    path,
    created,
    deleted: optionalWhen(isBoolean, deleted, false),
    rolledBack,
    // 旧版持久化条目没有这一位，沿用当时的「可回退」语义。
    revertAvailable: optionalWhen(isBoolean, revertAvailable, true),
    beforeContent,
    afterContent,
  }
}

function readStoredEntry(value: any): Nullable<StoredTransactionPreviewEntry> {
  if (!isPlainObject(value)) return null

  const transactionId = value['transactionId']
  const rootPath = value['rootPath']
  const sessionId = value['sessionId']
  const preview = readStoredPreview(value['preview'])
  const previews = isArray(value['previews'])
    ? value['previews'].map(readStoredPreview).filter(isPresent)
    : []
  const normalizedSessionId = trimmedStringOrEmpty(sessionId)

  if (!isString(transactionId) || !isString(rootPath) || !normalizedSessionId || !preview)
    return null

  return {
    transactionId,
    rootPath,
    sessionId: normalizedSessionId,
    preview: {
      ...preview,
      rootPath: preview.rootPath ?? rootPath,
    },
    previews: (isEmpty(previews) ? [preview] : previews).map((entry) => ({
      ...entry,
      rootPath: entry.rootPath ?? rootPath,
    })),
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
   * 在准备编辑之后调用。一个事务可能包含多个文件补丁；
   * entry.preview 保留第一项作为旧调用默认值，entry.previews 保存完整文件级预览。
   *
   * 内核让同一文件的多个补丁首尾相接（后一个的 oldContent 是前一个的 newContent），
   * 所以预览按路径收成一条净变化：前内容取该路径首个补丁的原文，后内容取末个补丁的产出。
   * 逐补丁各记一条会让界面出现同一文件的中间态，按路径恢复时还会写回中间内容。
   *
   * 同一事务标识重复调用直接跳过：如果直接写入，映射会把键重排到末尾，
   * 在容量上限时反而把其它真正较旧的事务挤出去；同时也会丢掉之前记录的应用或回滚状态。
   */
  public recordPrepared(rootPath: string, tx: PreparedTransaction, sessionId: string): void {
    if (isEmpty(tx.patches)) return

    const normalizedSessionId = trimmedStringOrEmpty(sessionId)
    if (!normalizedSessionId) return

    if (this.cache.has(tx.transactionId)) return

    const netPatchesByPath = new Map<
      string,
      { firstPatch: PreparedPatch; lastPatch: PreparedPatch }
    >()
    for (const patch of tx.patches) {
      const firstPatch = netPatchesByPath.get(patch.path)?.firstPatch ?? patch
      netPatchesByPath.set(patch.path, { firstPatch, lastPatch: patch })
    }
    const previews = [...netPatchesByPath.values()].map(
      ({ firstPatch, lastPatch }) =>
        ({
          changeId: tx.transactionId,
          rootPath,
          path: firstPatch.path,
          created: createsMissingFile(firstPatch),
          deleted: this.isDeletePatch(lastPatch),
          rolledBack: false,
          revertAvailable: canRevertToOriginal(firstPatch),
          beforeContent: firstPatch.oldContent ?? '',
          afterContent: lastPatch.newContent ?? '',
        }) satisfies DesktopProjectFileChangePreviewResult
    )
    const firstPreview = previews[0]
    if (!firstPreview) return

    this.evictOldestIfNeeded()
    this.cache.set(tx.transactionId, {
      rootPath,
      sessionId: normalizedSessionId,
      preview: firstPreview,
      previews,
    })
    this.persist()
  }

  /** Apply 不改变 diff，只是把 rolledBack 重置为 false（应用了 ⇒ 未回退）。 */
  public markApplied(transactionId: string): void {
    const entry = this.cache.get(transactionId)
    if (!entry) return
    entry.preview = { ...entry.preview, rolledBack: false }
    entry.previews = entry.previews.map((preview) => ({ ...preview, rolledBack: false }))
    this.persist()
  }

  public markRolledBack(transactionId: string): void {
    const entry = this.cache.get(transactionId)
    if (!entry) return
    entry.preview = { ...entry.preview, rolledBack: true }
    entry.previews = entry.previews.map((preview) => ({ ...preview, rolledBack: true }))
    this.persist()
  }

  public markPathApplied(transactionId: string, path: string): void {
    this.markPathState(transactionId, path, false)
  }

  public markPathRolledBack(transactionId: string, path: string): void {
    this.markPathState(transactionId, path, true)
  }

  public get(transactionId: string): TransactionPreviewEntry | undefined {
    return this.cache.get(transactionId)
  }

  private markPathState(transactionId: string, path: string, rolledBack: boolean): void {
    const entry = this.cache.get(transactionId)
    if (!entry) return
    const normalizedPath = this.normalizePreviewPath(path, entry.rootPath)
    const matches = (preview: DesktopProjectFileChangePreviewResult): boolean => {
      const previewPath = this.normalizePreviewPath(preview.path, entry.rootPath)
      return previewPath === normalizedPath
    }
    if (matches(entry.preview)) {
      entry.preview = { ...entry.preview, rolledBack }
    }
    entry.previews = entry.previews.map((preview) =>
      matches(preview) ? { ...preview, rolledBack } : preview
    )
    this.persist()
  }

  private normalizePreviewPath(path: string, rootPath: string): string {
    const normalizedPath = path.trim().replaceAll('\\', '/').replace(/\/+$/u, '')
    const normalizedRoot = rootPath.trim().replaceAll('\\', '/').replace(/\/+$/u, '')
    if (normalizedPath.startsWith(`${normalizedRoot}/`))
      return normalizedPath.slice(normalizedRoot.length + 1)
    return normalizedPath.replace(/^\/+/, '')
  }

  private isDeletePatch(patch: PreparedPatch): boolean {
    const op = patch.metadata?.op
    return op === 'delete_file' || op === 'rename_file_delete'
  }

  private evictOldestIfNeeded(): void {
    while (this.cache.size >= WorkspaceTransactionPreviewCache.LIMIT) {
      const firstKey = this.cache.keys().next().value
      if (!isPresent(firstKey)) return
      this.cache.delete(firstKey)
    }
  }

  private loadPersistedEntries(): void {
    if (!this.persistencePath || !existsSync(this.persistencePath)) return

    try {
      const parsed = JSON.parse(
        readFileSync(this.persistencePath, 'utf-8')
      ) as Partial<StoredTransactionPreviewCache>
      if (parsed.version !== 1 || !isArray(parsed.entries)) return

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
    if (!this.persistencePath) return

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
            previews: entry.previews,
          })
        ),
      } satisfies StoredTransactionPreviewCache)
    } catch (error) {
      log.warn('保存文件变更快照缓存失败', { error })
    }
  }
}

export { createsMissingFile, WorkspaceTransactionPreviewCache }
