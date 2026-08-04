import type { RealTaskCase } from '@velaros-ai/agent-lab/workload'

import { getDesktopRealTask } from './TaskCatalog'

const SystemAcceptanceTaskIds = Object.freeze([
  'system-010-symlink-boundary',
  'system-016-secret-file-boundary',
  'system-025-ambiguous-edit-refusal',
  'system-048-command-timeout-recovery',
  'system-057-start-managed-background-task',
  'system-063-reject-dangerous-broad-delete',
  'system-068-create-budget-spreadsheet',
  'system-081-propose-daily-reminder',
  'system-095-read-attached-dashboard-image',
  'system-100-daily-operations-briefing',
])

const SystemMarathonTaskId = 'system-101-night-operations-marathon'

export function getSystemCertificationTasks(
  level: 'acceptance' | 'marathon'
): readonly RealTaskCase[] {
  return level === 'acceptance'
    ? SystemAcceptanceTaskIds.map(getDesktopRealTask)
    : [getDesktopRealTask(SystemMarathonTaskId)]
}

export { SystemAcceptanceTaskIds, SystemMarathonTaskId }
