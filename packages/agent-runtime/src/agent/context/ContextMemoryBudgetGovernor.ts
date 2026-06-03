import { resolveContextWindowBudget } from '@velaros/core/utils/contextBudget'

import type { ContextLedgerEntry } from './ContextLedger'
import {
  type ContextMemoryReclaimAction,
  type ContextMemoryZoneId,
  ContextMemoryZoneIds,
  type ContextMemoryZonePolicy,
  DefaultContextMemoryZonePolicies,
} from './ContextMemoryZones'

export interface ContextMemoryBudgetLedgerEntry {
  zone: string
  estimatedTokens: number
}

export interface ContextMemoryBudgetGovernorInput {
  contextWindow: number
  usableContextWindow?: LooseOptional<number>
  reservedOutputTokens?: LooseOptional<number>
  safetyMarginPercent?: LooseOptional<number>
  ledger: readonly ContextMemoryBudgetLedgerEntry[]
  policies?: LooseOptional<Record<ContextMemoryZoneId, ContextMemoryZonePolicy>>
}

export interface ContextMemoryZoneBudgetSnapshot {
  zone: ContextMemoryZoneId
  reservedTokens: number
  limitTokens: number
  effectiveLimitTokens: number
  usedTokens: number
  overBudgetTokens: number
  priority: number
  reclaimOrder: ContextMemoryReclaimAction[]
}

export interface ContextMemoryBudgetAllocation {
  contextWindow: number
  usableContextWindow: number
  reservedOutputTokens: number
  safetyMarginPercent: number
  totalUsedTokens: number
  totalOverBudgetTokens: number
  zones: Record<ContextMemoryZoneId, ContextMemoryZoneBudgetSnapshot>
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function positiveFloor(value: unknown): number {
  return isFiniteNumber(value) ? Math.max(0, Math.floor(value)) : 0
}

function isContextMemoryZoneId(value: string): value is ContextMemoryZoneId {
  return (ContextMemoryZoneIds as readonly string[]).includes(value)
}

function resolveBudgetEnvelope(input: ContextMemoryBudgetGovernorInput): {
  contextWindow: number
  usableContextWindow: number
  reservedOutputTokens: number
  safetyMarginPercent: number
} {
  const explicitUsable = positiveFloor(input.usableContextWindow)
  if (explicitUsable > 0) {
    const contextWindow = Math.max(1, positiveFloor(input.contextWindow), explicitUsable)
    return {
      contextWindow,
      usableContextWindow: explicitUsable,
      reservedOutputTokens: positiveFloor(input.reservedOutputTokens),
      safetyMarginPercent: positiveFloor(input.safetyMarginPercent),
    }
  }

  return resolveContextWindowBudget({
    contextWindow: input.contextWindow,
    reservedOutputTokens: input.reservedOutputTokens,
    safetyMarginPercent: input.safetyMarginPercent,
  })
}

function resolveUsedTokensByZone(
  ledger: readonly ContextMemoryBudgetLedgerEntry[]
): Record<ContextMemoryZoneId, number> {
  const usedByZone = Object.fromEntries(
    ContextMemoryZoneIds.map((zone) => [zone, 0])
  ) as Record<ContextMemoryZoneId, number>

  for (const entry of ledger) {
    if (!isContextMemoryZoneId(entry.zone)) {
      continue
    }

    usedByZone[entry.zone] += positiveFloor(entry.estimatedTokens)
  }

  return usedByZone
}

function resolveBaseZoneBudgets(
  usableContextWindow: number,
  policies: Record<ContextMemoryZoneId, ContextMemoryZonePolicy>
): Record<
  ContextMemoryZoneId,
  Pick<
    ContextMemoryZoneBudgetSnapshot,
    'zone' | 'reservedTokens' | 'limitTokens' | 'priority' | 'reclaimOrder'
  >
> {
  return Object.fromEntries(
    ContextMemoryZoneIds.map((zone) => {
      const policy = policies[zone]
      const reservedTokens = Math.floor(usableContextWindow * Math.max(0, policy.reservedRatio))
      const limitTokens = Math.floor(usableContextWindow * Math.max(0, policy.limitRatio))
      return [
        zone,
        {
          zone,
          reservedTokens,
          limitTokens: Math.max(reservedTokens, limitTokens),
          priority: policy.priority,
          reclaimOrder: [...policy.reclaimOrder],
        },
      ]
    })
  ) as Record<
    ContextMemoryZoneId,
    Pick<
      ContextMemoryZoneBudgetSnapshot,
      'zone' | 'reservedTokens' | 'limitTokens' | 'priority' | 'reclaimOrder'
    >
  >
}

function resolveZoneEffectiveLimit(input: {
  zone: ContextMemoryZoneId
  usableContextWindow: number
  baseBudgets: ReturnType<typeof resolveBaseZoneBudgets>
  usedByZone: Record<ContextMemoryZoneId, number>
}): number {
  const target = input.baseBudgets[input.zone]
  let borrowableTokens = 0

  for (const otherZone of ContextMemoryZoneIds) {
    if (otherZone === input.zone) {
      continue
    }

    const budget = input.baseBudgets[otherZone]
    const protectedFloor = Math.max(budget.reservedTokens, input.usedByZone[otherZone])
    borrowableTokens += Math.max(0, budget.limitTokens - protectedFloor)
  }

  return Math.min(input.usableContextWindow, target.limitTokens + borrowableTokens)
}

export class ContextMemoryBudgetGovernor {
  public static allocate(input: ContextMemoryBudgetGovernorInput): ContextMemoryBudgetAllocation {
    const envelope = resolveBudgetEnvelope(input)
    const usableContextWindow = Math.max(1, Math.floor(envelope.usableContextWindow))
    const policies = input.policies ?? DefaultContextMemoryZonePolicies
    const usedByZone = resolveUsedTokensByZone(input.ledger)
    const baseBudgets = resolveBaseZoneBudgets(usableContextWindow, policies)

    const zones = Object.fromEntries(
      ContextMemoryZoneIds.map((zone) => {
        const base = baseBudgets[zone]
        const usedTokens = usedByZone[zone]
        const effectiveLimitTokens = resolveZoneEffectiveLimit({
          zone,
          usableContextWindow,
          baseBudgets,
          usedByZone,
        })
        const snapshot: ContextMemoryZoneBudgetSnapshot = {
          ...base,
          effectiveLimitTokens,
          usedTokens,
          overBudgetTokens: Math.max(0, usedTokens - effectiveLimitTokens),
        }
        return [zone, snapshot]
      })
    ) as Record<ContextMemoryZoneId, ContextMemoryZoneBudgetSnapshot>

    return {
      ...envelope,
      usableContextWindow,
      totalUsedTokens: ContextMemoryZoneIds.reduce(
        (sum, zone) => sum + zones[zone].usedTokens,
        0
      ),
      totalOverBudgetTokens: ContextMemoryZoneIds.reduce(
        (sum, zone) => sum + zones[zone].overBudgetTokens,
        0
      ),
      zones,
    }
  }

  public static annotateLedger<TEntry extends ContextLedgerEntry>(
    ledger: readonly TEntry[],
    allocation: ContextMemoryBudgetAllocation
  ): TEntry[] {
    return ledger.map((entry) => {
      const budget = allocation.zones[entry.zone]
      return {
        ...entry,
        zoneReservedTokens: budget.reservedTokens,
        zoneLimitTokens: budget.limitTokens,
        zoneEffectiveLimitTokens: budget.effectiveLimitTokens,
        zoneUsedTokens: budget.usedTokens,
        zoneOverBudgetTokens: budget.overBudgetTokens,
      }
    })
  }

  public static resolveZoneCharBudget(
    allocation: ContextMemoryBudgetAllocation,
    zone: ContextMemoryZoneId
  ): number {
    return Math.max(0, allocation.zones[zone].effectiveLimitTokens) * 4
  }
}
