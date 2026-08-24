import type { RealTaskCase } from '@velaros-ai/agent-lab/workload'

import { getDesktopRealTask } from './TaskCatalog'

const SystemAcceptanceTaskIds = Object.freeze([
  'scenario-system-operations-delivery-pack',
  'scenario-system-invoice-organizer',
  'scenario-system-release-readiness',
])

const SystemMarathonTaskId = 'scenario-system-meeting-pack'

export function getSystemCertificationTasks(
  level: 'acceptance' | 'marathon'
): readonly RealTaskCase[] {
  return level === 'acceptance'
    ? SystemAcceptanceTaskIds.map(getDesktopRealTask)
    : [getDesktopRealTask(SystemMarathonTaskId)]
}

export { SystemAcceptanceTaskIds, SystemMarathonTaskId }
