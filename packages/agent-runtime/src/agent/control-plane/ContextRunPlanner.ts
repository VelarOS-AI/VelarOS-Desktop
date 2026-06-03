import { resolveModelContextWindow } from '@velaros/core/constants/chat'

import { ContextMemoryBudgetGovernor } from '../context'

import type { ContextRunPlan } from './AgentRunPlan'

export interface PlanContextRunInput {
  model: string
  contextWindow?: number
  toolSchemaChars?: Readonly<Record<string, number>>
}

function planContextRun(input: PlanContextRunInput): ContextRunPlan {
  const contextWindow = input.contextWindow ?? resolveModelContextWindow(input.model)
  const zoneAllocation = ContextMemoryBudgetGovernor.allocate({
    contextWindow,
    ledger: [],
  })

  return {
    contextWindow,
    usableContextWindow: zoneAllocation.usableContextWindow,
    zoneAllocation,
    toolSchemaCharBudget: ContextMemoryBudgetGovernor.resolveZoneCharBudget(
      zoneAllocation,
      'tool-schemas'
    ),
    payloadPolicy: 'dedupe-and-reference',
    pressure: 'none',
  }
}

export { planContextRun }
