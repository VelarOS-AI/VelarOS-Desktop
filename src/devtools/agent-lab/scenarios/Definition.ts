import type { RealTaskCase } from '@velaros-ai/agent-lab/workload'

import {
  createDesktopTaskCase,
  type DesktopTaskDefinition,
} from '../corpus/Definition'

export type ScenarioExecutionMode = 'goal' | 'plan-reviewed'

export type ScenarioEventTrigger =
  | { readonly kind: 'elapsed-ms'; readonly atLeast: number }
  | { readonly kind: 'tool-calls'; readonly atLeast: number }
  | { readonly kind: 'context-percent'; readonly atLeast: number }
  | { readonly kind: 'first-tool-error' }
  | { readonly kind: 'after-first-settle' }

export interface ScenarioUserEvent {
  readonly id: string
  readonly trigger: ScenarioEventTrigger
  readonly message: string
}

export interface DesktopScenarioProfile {
  readonly executionMode: ScenarioExecutionMode
  readonly targetMinutes: readonly [number, number]
  readonly deliverables: readonly string[]
  readonly qualityAxes: readonly string[]
  readonly userEvents: readonly ScenarioUserEvent[]
}

export interface DesktopScenarioDefinition extends DesktopTaskDefinition {
  readonly scenario: DesktopScenarioProfile
  readonly workspaceIsolation: 'isolated'
}

function visibleDeliveryContract(definition: DesktopScenarioDefinition): string[] {
  const lines = new Set<string>()
  for (const contract of definition.acceptance) {
    const path = typeof contract.parameters.path === 'string' ? contract.parameters.path : null
    if (!path || path === '.agent-lab-browser-state.json') continue
    if (contract.parameters.fixtureDigestUnchanged === true) {
      lines.add(`不得修改输入或验证夹具：${path}`)
      continue
    }
    const property =
      typeof contract.parameters.property === 'string' ? contract.parameters.property : null
    lines.add(property ? `交付 ${path}，其中包含字段 ${property}` : `交付 ${path}`)
  }
  return [...lines]
}

export function createDesktopScenarioCase(
  definition: DesktopScenarioDefinition
): RealTaskCase {
  const deliveryContract = visibleDeliveryContract(definition)
  return createDesktopTaskCase({
    ...definition,
    prompt:
      deliveryContract.length > 0
        ? `${definition.prompt}\n\n明确交付路径（属于用户需求，不是隐藏验收）：\n${deliveryContract.map((line) => `- ${line}`).join('\n')}`
        : definition.prompt,
    fixture: {
      ...definition.fixture,
      parameters: {
        ...(definition.fixture.parameters ?? {}),
        scenario: definition.scenario,
      },
    },
    labels: ['real-scenario', 'long-running', 'goal-driven', ...definition.labels],
  })
}

export function scenarioProfile(taskCase: RealTaskCase): DesktopScenarioProfile {
  const value = taskCase.workspace.parameters.scenario
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Task ${taskCase.id} is not a long-running scenario`)
  }
  return value as unknown as DesktopScenarioProfile
}
