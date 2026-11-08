import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'

import { closedStorageResourceError } from '../../domain/rules/StorageRules'
import type { SnapshotWriteState } from '../../domain/types/StorageTypes'

import type { SnapshotWriteBatchApi } from './SnapshotWriteBatch'
import { SnapshotWriteBatch } from './SnapshotWriteBatch'

/** 同资源异步写串行；同步写使先前已准入的全量快照失效。 */
interface SnapshotWriteQueueApi {
  /** 等待本次读取前已准入的写入与暂存清理完成。 */
  flush(key: string): Promise<void>
  /** 停止准入并等待在途准备和暂存清理完成；之后可安全删除目录。 */
  close(key: string): Promise<void>
  /** 全量快照在后续同步写入后失效，返回是否实际提交。 */
  run(
    key: string,
    prepare: (batch: SnapshotWriteBatchApi) => Promise<boolean | void>
  ): Promise<boolean>
  /** 同步写优先于已准入的异步快照；显式 false 表示完全没有写盘。 */
  runSync<T>(key: string, write: () => T): T
}

class SnapshotWriteQueue implements SnapshotWriteQueueApi {
  private readonly queue = createKeyedSerialQueue()
  private readonly states = new Map<string, SnapshotWriteState>()
  /** 删除后的资源 ID 在本进程内不复用；迟到 IPC 与工具写入不能重新创建它。 */
  private readonly closed = new Set<string>()

  public async flush(key: string): Promise<void> {
    await this.queue.run(key, async () => undefined)
  }

  /** 立即拒收并使在途快照失效；等待所有准备与暂存清理完成后，调用方才可删除目录。 */
  public async close(key: string): Promise<void> {
    this.closed.add(key)
    const state = this.states.get(key)
    if (state) state.generation = {}
    await this.queue.run(key, async () => undefined)
  }

  public async run(
    key: string,
    prepare: (batch: SnapshotWriteBatchApi) => Promise<boolean | void>
  ): Promise<boolean> {
    if (this.closed.has(key)) return false
    const state = this.acquire(key)
    const admittedGeneration = state.generation
    try {
      return await this.queue.run(key, async () => {
        if (this.closed.has(key) || state.generation !== admittedGeneration) return false
        const batch = new SnapshotWriteBatch()
        try {
          const accepted = await prepare(batch)
          if (this.closed.has(key) || state.generation !== admittedGeneration) return false
          // @arch-guard:suspend code-style/forbid-redundant-strict-literal-comparison 理由：void 准备结果代表有效写计划，只排除显式 false。
          if (accepted === false) return false
          batch.commit()
          return true
        } finally {
          batch.dispose()
        }
      })
    } finally {
      this.release(key, state)
    }
  }

  public runSync<T>(key: string, write: () => T): T {
    if (this.closed.has(key)) throw closedStorageResourceError(key)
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

/** 创建一个由存储 owner 持有的快照写入域。 */
export function createSnapshotWriteQueue(): SnapshotWriteQueueApi {
  return new SnapshotWriteQueue()
}
