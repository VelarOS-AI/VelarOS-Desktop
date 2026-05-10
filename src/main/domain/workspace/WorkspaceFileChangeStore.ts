import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import type { SystemFileChangePreviewResult, WorkspaceFileChangeDescriptor } from '@shared/types'

/**
 * 简单行级 diff 计数：对比 before/after 各行的 Set 差集，
 * 不需要引入外部依赖，性能对正常大小的源文件足够。
 */
function diffLineCount(before: string, after: string): { added: number; removed: number } {
  const beforeLines = before ? before.split('\n') : []
  const afterLines = after ? after.split('\n') : []
  const beforeSet = new Map<string, number>()
  for (const line of beforeLines) {
    beforeSet.set(line, (beforeSet.get(line) ?? 0) + 1)
  }
  const afterSet = new Map<string, number>()
  for (const line of afterLines) {
    afterSet.set(line, (afterSet.get(line) ?? 0) + 1)
  }
  let added = 0
  let removed = 0
  for (const [line, count] of afterSet) {
    const beforeCount = beforeSet.get(line) ?? 0
    if (count > beforeCount) added += count - beforeCount
  }
  for (const [line, count] of beforeSet) {
    const afterCount = afterSet.get(line) ?? 0
    if (count > afterCount) removed += count - afterCount
  }
  return { added, removed }
}

/** 持久化到本地存储文件中的快照集合格式。 */
interface StoredWorkspaceFileChangeSnapshots {
  version: 1
  savedAt: number
  snapshots: WorkspaceFileChangeSnapshot[]
}

/** 单次文件修改的完整前后态，用于预览、回退和恢复。 */
interface WorkspaceFileChangeSnapshot {
  changeId: string
  path: string
  created: boolean
  beforeContent: string
  afterContent: string
  capturedAt: number
  rolledBackAt: number | null
}

/**
 * 文件变更快照存储。
 *
 * 这不是 Git 替代品，而是给“工具刚刚改了某个文件，用户想撤销/恢复这一次”使用的轻量快照。
 * 快照会保留在内存里，并在传入 storageFilePath 时尽量持久化到磁盘。
 */
class WorkspaceFileChangeStore {
  // Map 保留插入顺序，trim 时可以从最早的 key 开始删除。
  private readonly snapshots = new Map<string, WorkspaceFileChangeSnapshot>()
  // 限制快照数量，避免长期使用后本地状态文件无限增长。
  private readonly maxSnapshots = 240

  constructor(private readonly storageFilePath: string | null = null) {
    this.load()
  }

  /** 捕获一次文件变更，返回可交给上层保存/展示的 changeId。 */
  capture(input: {
    path: string
    created: boolean
    beforeContent: string
    afterContent: string
  }): WorkspaceFileChangeDescriptor {
    const changeId = randomUUID()
    const { added, removed } = diffLineCount(input.beforeContent, input.afterContent)

    this.snapshots.set(changeId, {
      changeId,
      path: input.path,
      created: input.created,
      beforeContent: input.beforeContent,
      afterContent: input.afterContent,
      capturedAt: Date.now(),
      rolledBackAt: null,
    })
    this.trim()
    this.persist()

    return {
      changeId,
      path: input.path,
      created: input.created,
      added,
      removed,
    }
  }

  /** 读取预览数据，不暴露内部 capturedAt 等维护字段。 */
  getPreview(changeId: string): SystemFileChangePreviewResult | null {
    const snapshot = this.snapshots.get(changeId)
    if (!snapshot) {
      return null
    }

    return {
      changeId: snapshot.changeId,
      path: snapshot.path,
      created: snapshot.created,
      rolledBack: snapshot.rolledBackAt !== null,
      beforeContent: snapshot.beforeContent,
      afterContent: snapshot.afterContent,
    }
  }

  /** 读取完整快照，供回退/恢复服务使用。 */
  getSnapshot(changeId: string): WorkspaceFileChangeSnapshot | null {
    return this.snapshots.get(changeId) ?? null
  }

  /** 标记快照已经回退；重复调用保持第一次回退时间。 */
  markRolledBack(changeId: string): WorkspaceFileChangeSnapshot | null {
    const snapshot = this.getSnapshot(changeId)
    if (!snapshot) {
      return null
    }

    snapshot.rolledBackAt = snapshot.rolledBackAt ?? Date.now()
    this.persist()
    return snapshot
  }

  /** 标记快照已恢复到 afterContent。 */
  markRestored(changeId: string): WorkspaceFileChangeSnapshot | null {
    const snapshot = this.getSnapshot(changeId)
    if (!snapshot) {
      return null
    }

    snapshot.rolledBackAt = null
    this.persist()
    return snapshot
  }

  /** 从磁盘加载历史快照；文件损坏时清空内存状态，避免坏数据影响后续操作。 */
  private load(): void {
    if (!this.storageFilePath || !existsSync(this.storageFilePath)) {
      return
    }

    try {
      const raw = readFileSync(this.storageFilePath, 'utf-8')
      const parsed = JSON.parse(raw) as Partial<StoredWorkspaceFileChangeSnapshots>

      if (parsed.version !== 1 || !Array.isArray(parsed.snapshots)) {
        return
      }

      parsed.snapshots
        .flatMap((snapshot) => this.normalizeSnapshot(snapshot))
        .sort((left, right) => left.capturedAt - right.capturedAt)
        .forEach((snapshot) => {
          this.snapshots.set(snapshot.changeId, snapshot)
        })

      this.trim()
    } catch {
      this.snapshots.clear()
    }
  }

  /** 校验并归一化单条持久化快照，格式不对的记录直接丢弃。 */
  private normalizeSnapshot(value: unknown): WorkspaceFileChangeSnapshot[] {
    if (!value || typeof value !== 'object') {
      return []
    }

    const record = value as Record<string, unknown>
    const changeId = record.changeId
    const path = record.path
    const created = record.created
    const beforeContent = record.beforeContent
    const afterContent = record.afterContent
    const capturedAt = record.capturedAt
    const rolledBackAt = record.rolledBackAt

    if (
      typeof changeId !== 'string' ||
      !changeId.trim() ||
      typeof path !== 'string' ||
      !path.trim() ||
      typeof created !== 'boolean' ||
      typeof beforeContent !== 'string' ||
      typeof afterContent !== 'string'
    ) {
      return []
    }

    return [
      {
        changeId,
        path,
        created,
        beforeContent,
        afterContent,
        capturedAt:
          typeof capturedAt === 'number' && Number.isFinite(capturedAt) ? capturedAt : Date.now(),
        rolledBackAt:
          typeof rolledBackAt === 'number' && Number.isFinite(rolledBackAt) ? rolledBackAt : null,
      },
    ]
  }

  /**
   * 尽量持久化快照。
   *
   * 先写临时文件再 rename，减少进程中断时留下半截 JSON 的概率；
   * 持久化失败不会影响内存里的撤销能力。
   */
  private persist(): void {
    if (!this.storageFilePath) {
      return
    }

    try {
      mkdirSync(dirname(this.storageFilePath), { recursive: true })
      const tempPath = `${this.storageFilePath}.tmp`
      writeFileSync(
        tempPath,
        JSON.stringify({
          version: 1,
          savedAt: Date.now(),
          snapshots: [...this.snapshots.values()],
        } satisfies StoredWorkspaceFileChangeSnapshots),
        'utf-8'
      )
      renameSync(tempPath, this.storageFilePath)
    } catch {
      // Keep the in-memory snapshot usable even if disk persistence is unavailable.
    }
  }

  /** 保留最新 maxSnapshots 条快照。 */
  private trim(): void {
    while (this.snapshots.size > this.maxSnapshots) {
      const oldestKey = this.snapshots.keys().next().value
      if (!oldestKey) {
        break
      }

      this.snapshots.delete(oldestKey)
    }
  }
}

export { WorkspaceFileChangeStore }
