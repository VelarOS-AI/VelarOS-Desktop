import type { RealTaskCase } from '@velaros-ai/agent-lab/workload'

import { createDesktopScenarioCase } from './Definition'
import { DesktopScenarioDefinitions } from './ScenarioDefinitions'

export const DesktopScenarioTaskCatalog: readonly RealTaskCase[] = Object.freeze(
  DesktopScenarioDefinitions.map(createDesktopScenarioCase)
)

export function getDesktopScenarioTask(id: string): RealTaskCase {
  const task = DesktopScenarioTaskCatalog.find((candidate) => candidate.id === id)
  if (!task) throw new Error(`Unknown long-running scenario: ${id}`)
  return task
}

export { DesktopScenarioDefinitions }
export type {
  DesktopScenarioDefinition,
  DesktopScenarioProfile,
  ScenarioEventTrigger,
  ScenarioUserEvent,
} from './Definition'
