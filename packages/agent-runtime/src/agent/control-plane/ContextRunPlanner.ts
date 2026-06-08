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
  toolSchemaBudgetScale?: number
}

class ContextRunPlanner {
  public plan(input: PlanContextRunInput): ContextRunPlan {
    const contextWindow = input.contextWindow ?? resolveModelContextWindow(input.model)
    const zoneAllocation = ContextMemoryBudgetGovernor.allocate({
      contextWindow,
      ledger: this.buildContextLedger(input),
    })
    const toolSchemaBudgetScale = this.resolveToolSchemaBudgetScale(input.toolSchemaBudgetScale)
    const baseToolSchemaCharBudget = ContextMemoryBudgetGovernor.resolveZoneCharBudget(
      zoneAllocation,
      'tool-schemas'
    )

    return {
      contextWindow,
      usableContextWindow: zoneAllocation.usableContextWindow,
      zoneAllocation,
      toolSchemaCharBudget: Math.floor(baseToolSchemaCharBudget * toolSchemaBudgetScale),
      toolSchemaBudgetScale,
      payloadPolicy: 'dedupe-and-reference',
      pressure: this.resolvePlanPressure(zoneAllocation),
    }
  }

  private buildContextLedger(input: PlanContextRunInput): ContextMemoryBudgetLedgerEntry[] {
    const toolSchemaChars = this.sumPositive(Object.values(input.toolSchemaChars ?? {}))
    if (toolSchemaChars <= 0) return []

    return [
      {
        zone: 'tool-schemas',
        estimatedTokens: estimateBlockTokens(toolSchemaChars),
      },
    ]
  }

  private sumPositive(values: Iterable<number>): number {
    let total = 0

    for (const value of values) {
      total += Math.max(0, value)
    }

    return total
  }

  private resolveToolSchemaBudgetScale(value: unknown): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return 1
    return Math.min(1, Math.max(0.25, value))
  }

  private resolvePlanPressure(
    allocation: ContextRunPlan['zoneAllocation']
  ): ProviderRequestPressureKind {
    if (allocation.totalOverBudgetTokens <= 0) return 'none'

    const toolSchemaOverBudget = allocation.zones['tool-schemas'].overBudgetTokens > 0
    if (
      toolSchemaOverBudget &&
      allocation.totalOverBudgetTokens > allocation.zones['tool-schemas'].overBudgetTokens
    ) return 'mixed'

    return toolSchemaOverBudget ? 'tool-schema' : 'tokens'
  }
}

const contextRunPlanner = new ContextRunPlanner()

export { contextRunPlanner, ContextRunPlanner }
