/** 存储 owner 只在本次写入提交成功（或盘面已是相同内容）后返回此回执。 */
export interface StorageCommittedReceipt {
  status: 'committed'
}

export type StorageCommitReceipt =
  | StorageCommittedReceipt
  | {
      status: 'not-committed'
      /** not-applied 保留既有快照队列的统一拒绝语义，不猜测具体是哪道准入门。 */
      reason: 'not-applied' | 'write-failed' | 'unavailable'
    }
