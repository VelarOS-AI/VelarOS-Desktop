import { randomUUID } from 'node:crypto'
import { existsSync, renameSync, rmSync } from 'node:fs'

import { isEmpty, Log } from '@velaros-ai/velaros/core'
import { writeJsonFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'

/**
 * 快照写入先异步准备临时文件，再在同一个同步提交段发布和清理。
 * 同步退出保存会换代，使较早的异步快照不能在稍后覆盖它；正式文件只在提交段改变。
 * 这保证进程内写入顺序，不把多文件 rename 宣称为跨进程或断电事务。
 */
/** 异步准备仅登记发布与清理计划；正式文件在同步提交段改变。 */
export interface SnapshotWriteBatchApi {
  prepareAll(operations: Array<Promise<unknown>>): Promise<void>
  stageJson(
    destination: string,
    payload: unknown,
    options?: { trailingNewline?: boolean }
  ): Promise<void>
  remove(path: string, recursive?: boolean): void
  afterCommit(callback: () => void): void
}

export class SnapshotWriteBatch implements SnapshotWriteBatchApi {
  private readonly files: Array<{ temporary: string; destination: string }> = []
  private readonly removals: Array<{ path: string; recursive: boolean }> = []
  private readonly failures: unknown[] = []
  private readonly committed: Array<() => void> = []

  /** 并行准备必须全部结束再退出；其中一项失败时，兄弟项仍可能在读取后创建暂存文件。 */
  public async prepareAll(operations: Array<Promise<unknown>>): Promise<void> {
    const results = await Promise.allSettled(operations)
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason
    }
  }

  public async stageJson(
    destination: string,
    payload: unknown,
    options: { trailingNewline?: boolean } = {}
  ): Promise<void> {
    const temporary = `${destination}.${randomUUID()}.pending`
    this.files.push({ temporary, destination })
    try {
      await writeJsonFileAtomically(temporary, payload, options)
      // @arch-guard:suspend code-style/require-error-logging 理由：先等待全部暂存收敛，commit 再向原调用方抛出保存错误。
    } catch (error) {
      // 先等同批其余暂存收敛，commit 再上报；不能提前清理仍在写入的并行临时文件。
      this.failures.push(error)
    }
  }

  public remove(path: string, recursive = false): void {
    this.removals.push({ path, recursive })
  }

  public afterCommit(callback: () => void): void {
    this.committed.push(callback)
  }

  public commit(): void {
    if (!isEmpty(this.failures)) throw this.failures[0]
    // 版本检查与这些 rename 之间不能 await，否则同步保存仍能插入旧提交之前。
    for (const file of this.files) renameSync(file.temporary, file.destination)
    for (const removal of this.removals)
      rmSync(removal.path, { recursive: removal.recursive, force: true })
    for (const callback of this.committed) callback()
  }

  public dispose(): void {
    for (const file of this.files) {
      try {
        if (existsSync(file.temporary)) rmSync(file.temporary, { force: true })
      } catch (error) {
        Log.tag('SnapshotWriteQueue').warn('快照暂存文件清理失败', {
          path: file.temporary,
          error,
        })
      }
    }
  }
}
