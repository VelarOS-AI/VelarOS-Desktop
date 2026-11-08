/** Desktop 数据根覆盖规则的显式输入。 */
export interface DataRootResolverInput {
  readonly argv: readonly string[]
  readonly env: Readonly<Record<string, string | undefined>>
  readonly platformDefault: string
  readonly cwd: string
}

/** 持锁者信息只用于诊断；目录所有权由 SQLite 排他事务决定。 */
export interface DataRootLockRecord {
  readonly pid: number
  readonly version: string
  readonly startedAt: string
  readonly ownerId: string
}

export type DataRootLockHolder = DataRootLockRecord | { readonly unknown: true }
export type DataRootLockAcquisition =
  { readonly acquired: true } | { readonly acquired: false; readonly heldBy: DataRootLockHolder }

interface SchemaGenerationRecord {
  readonly generation: number
  readonly writerVersion: string
}

export type SchemaGenerationReadResult =
  | { readonly kind: 'absent' }
  | { readonly kind: 'record'; readonly record: SchemaGenerationRecord }
  | { readonly kind: 'corrupt' }

export type SchemaGenerationAssessment =
  | { readonly blocked: false }
  | {
      readonly blocked: true
      readonly reason: 'mismatch' | 'corrupt'
      readonly rootGeneration: Nullable<number>
      readonly writerVersion: string
      readonly supportedGeneration: number
    }

/** 同步写入递增代际，在途异步保存持有同一个状态。 */
export interface SnapshotWriteState {
  generation: object
  pending: number
  /** 仅保留最近真正提交的回收工作，读者和准备者全部离开后执行。 */
  cleanup?: () => void
}

/** 存储 owner 只在本次写入提交成功（或盘面已是相同内容）后返回此回执。 */
interface StorageCommittedReceipt {
  status: 'committed'
}

export type StorageCommitReceipt =
  | StorageCommittedReceipt
  | {
      status: 'not-committed'
      /** not-applied 保留既有快照队列的统一拒绝语义，不猜测具体是哪道准入门。 */
      reason: 'not-applied' | 'write-failed' | 'unavailable'
    }
