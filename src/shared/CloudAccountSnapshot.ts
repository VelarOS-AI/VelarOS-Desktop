// 账号内容变化与同步完成分开判断，校验时间不驱动界面更新。
import type { CloudAccountSnapshot } from '@velaros/ipc'

import { stableStringify } from '@velaros-ai/velaros/core'

export function areCloudAccountSnapshotsEqual(
  previous: CloudAccountSnapshot,
  next: CloudAccountSnapshot
): boolean {
  const { updatedAt: _previousUpdatedAt, ...previousContent } = previous
  const { updatedAt: _nextUpdatedAt, ...nextContent } = next
  return stableStringify(previousContent) === stableStringify(nextContent)
}
