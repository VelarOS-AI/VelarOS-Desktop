import { resolveModelContextWindow } from '@velaros/core/constants/chat'

import {
  ContextMemoryBudgetGovernor,
  type ContextMemoryBudgetLedgerEntry,
  estimateBlockTokens,
  type ProviderRequestPressureKind,
} from '../context'

import type { ContextRunPlan } from './AgentRunPlan'

export interface PlanContextRunInput {
  model: string
  contextWindow?: number
  toolSchemaChars?: Readonly<Record<string, number>>
}

function sumPositive(values: Iterable<number>): number {
  let total = 0

  for (const value of values) {
    total += Math.max(0, value)
  }

  return total
}

function buildContextLedger(input: PlanContextRunInput): ContextMemoryBudgetLedgerEntry[] {
  const toolSchemaChars = sumPositive(Object.values(input.toolSchemaChars ?? {}))
  if (toolSchemaChars <= 0) {
    return []
  }

  return [
    {
      zone: 'tool-schemas',
      estimatedTokens: estimateBlockTokens(toolSchemaChars),
    },
  ]
}

function resolvePlanPressure(
  allocation: ContextRunPlan['zoneAllocation']
): ProviderRequestPressureKind {
  if (allocation.totalOverBudgetTokens <= 0) {
    return 'none'
  }

  const toolSchemaOverBudget = allocation.zones['tool-schemas'].overBudgetTokens > 0
  if (
    toolSchemaOverBudget &&
    allocation.totalOverBudgetTokens > allocation.zones['tool-schemas'].overBudgetTokens
  ) {
    return 'mixed'
  }

  return toolSchemaOverBudget ? 'tool-schema' : 'tokens'
}

function planContextRun(input: PlanContextRunInput): ContextRunPlan {
  const contextWindow = input.contextWindow ?? resolveModelContextWindow(input.model)
  const zoneAllocation = ContextMemoryBudgetGovernor.allocate({
    contextWindow,
    ledger: buildContextLedger(input),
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
    pressure: resolvePlanPressure(zoneAllocation),
  }
}

export { planContextRun }
