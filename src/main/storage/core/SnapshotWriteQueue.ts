import { randomUUID } from 'node:crypto'
import { existsSync, renameSync, rmSync } from 'node:fs'

import { isEmpty, Log } from '@velaros-ai/core'
import type { AppError } from '@velaros-ai/core/error'
import { writeJsonFileAtomically } from '@velaros-ai/core/utils/FilePersistence'

import { userFacingError } from '@shared/errors/UserFacingError'

import { KeyedSerialQueue } from './SerialQueue'

/**
 * 快照写入先异步准备临时文件，再在同一个同步提交段发布和清理。
 * 同步退出保存会换代，使较早的异步快照不能在稍后覆盖它；正式文件只在提交段改变。
 * 这保证进程内写入顺序，不把多文件 rename 宣称为跨进程或断电事务。
 */
class SnapshotWriteBatch {
  private readonly files: Array<{ temporary: string; destination: string }> = []
  private readonly removals: Array<{ path: string; recursive: boolean }> = []
  private readonly failures: unknown[] = []
  private readonly committed: Array<() => void> = []

  /** 并行准备必须全部结束再退出；其中一项失败时，兄弟项仍可能在读取后创建暂存文件。 */
  public async prepareAll(operations: Promise<unknown>[]): Promise<void> {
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

interface SnapshotWriteState {
  generation: object
  pending: number
}

/** 同资源异步写串行；同步写使先前全量快照失效，读改写则重新基于最新盘面合并。 */
class SnapshotWriteQueue {
  private readonly queue = new KeyedSerialQueue()
  private readonly states = new Map<string, SnapshotWriteState>()
  /** 删除后的资源 ID 在本进程内不复用；迟到 IPC 与工具写入不能重新创建它。 */
  private readonly closed = new Set<string>()

  /** 立即拒收并使在途快照失效；等待所有准备与暂存清理完成后，调用方才可删除目录。 */
  public async close(key: string): Promise<void> {
    this.closed.add(key)
    const state = this.states.get(key)
    if (state) state.generation = {}
    await this.queue.run(key, async () => undefined)
  }

  public run(
    key: string,
    prepare: (batch: SnapshotWriteBatch) => Promise<boolean | void>
  ): Promise<boolean> {
    return this.runPrepared(key, prepare, false)
  }

  /** prepare 只能读取状态和构造写计划；换代时会重跑，不得执行工具或外部副作用。 */
  public async update(
    key: string,
    prepare: (batch: SnapshotWriteBatch) => Promise<void>
  ): Promise<void> {
    const committed = await this.runPrepared(key, prepare, true)
    if (!committed) throw this.closedError(key)
  }

  public runSync<T>(key: string, write: () => T): T {
    if (this.closed.has(key)) throw this.closedError(key)
    const state = this.acquire(key)
    try {
      const result = write()
      // false 表示校验拒绝、完全没有写盘；它不能撤销此前合法的异步保存。
      // @arch-guard:suspend code-style/forbid-redundant-strict-literal-comparison 理由：void 同步写也算提交，只排除显式 false。
      if (result !== false) state.generation = {}
      return result
    } catch (error) {
      // 同步多文件写可能已经完成一部分，旧快照不得再发布覆盖这次失败现场。
      state.generation = {}
      throw error
    } finally {
      this.release(key, state)
    }
  }

  private async runPrepared(
    key: string,
    prepare: (batch: SnapshotWriteBatch) => Promise<boolean | void>,
    rebase: boolean
  ): Promise<boolean> {
    if (this.closed.has(key)) return false
    const state = this.acquire(key)
    const admittedGeneration = state.generation
    try {
      return await this.queue.run(key, async () => {
        while (true) {
          if (this.closed.has(key)) return false
          if (!rebase && state.generation !== admittedGeneration) return false
          const generation = state.generation
          const batch = new SnapshotWriteBatch()
          try {
            const accepted = await prepare(batch)
            if (this.closed.has(key)) return false
            if (generation !== state.generation) {
              if (rebase) continue
              return false
            }
            // @arch-guard:suspend code-style/forbid-redundant-strict-literal-comparison 理由：void 准备结果代表有效写计划，只排除显式 false。
            if (accepted === false) return false
            batch.commit()
            return true
          } finally {
            batch.dispose()
          }
        }
      })
    } finally {
      this.release(key, state)
    }
  }

  private closedError(key: string): AppError {
    return userFacingError(
      'STORAGE_RESOURCE_CLOSED',
      '会话已删除，拒绝迟到的存储写入。',
      { key: 'errors.storage.sessionClosed' },
      { context: { key } }
    )
  }

  private acquire(key: string): SnapshotWriteState {
    const state = this.states.get(key) ?? { generation: {}, pending: 0 }
    state.pending += 1
    this.states.set(key, state)
    return state
  }

  private release(key: string, state: SnapshotWriteState): void {
    state.pending -= 1
    if (state.pending === 0) this.states.delete(key)
  }
}

export { SnapshotWriteQueue }
export type { SnapshotWriteBatch }
