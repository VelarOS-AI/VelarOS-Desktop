import { last } from '@velaros-ai/core'

import type { FlaggedTaskRecord, FlaggedTaskStatus } from '@velaros/ipc'

const FlaggedTaskStatusPriority: Record<FlaggedTaskStatus, number> = {
  running: 0,
  queued: 1,
  pending: 2,
  failed: 3,
  completed: 4,
  dismissed: 5,
}

const FlaggedTaskLifecycleOrder: Record<FlaggedTaskStatus, number> = {
  pending: 0,
  queued: 1,
  running: 2,
  completed: 3,
  failed: 3,
  dismissed: 3,
}

export function sortFlaggedTaskRecords(records: readonly FlaggedTaskRecord[]): FlaggedTaskRecord[] {
  return [...records].sort((left, right) => {
    const statusDelta =
      FlaggedTaskStatusPriority[left.status] - FlaggedTaskStatusPriority[right.status]
    return statusDelta || right.updatedAt - left.updatedAt
  })
}

/** IPC response 与主动推送同毫秒到达时，不让 queued 响应覆盖已经 running 的推送。 */
export function shouldReplaceFlaggedTaskRecord(
  current: FlaggedTaskRecord,
  incoming: FlaggedTaskRecord
): boolean {
  if (incoming.updatedAt !== current.updatedAt) return incoming.updatedAt > current.updatedAt
  return FlaggedTaskLifecycleOrder[incoming.status] >= FlaggedTaskLifecycleOrder[current.status]
}

export function getFlaggedTaskWorkspaceLabel(record: FlaggedTaskRecord): string {
  const root = record.suggestion.workspaceRoot?.trim().replace(/[/\\]+$/u, '')
  if (!root) return ''
  return last(root.split(/[/\\]/u)) ?? root
}

export function flaggedTaskHasExecution(record: FlaggedTaskRecord): boolean {
  return record.status !== 'pending' && record.status !== 'dismissed'
}

export function getFlaggedTaskReplayStatus(
  status: FlaggedTaskStatus
): 'success' | 'failed' | 'skipped' {
  if (status === 'failed') return 'failed'
  if (status === 'dismissed') return 'skipped'
  return 'success'
}
