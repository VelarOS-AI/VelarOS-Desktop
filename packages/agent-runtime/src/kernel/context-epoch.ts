import type { ProviderTurnEventReducer } from './provider-events'

export type KernelContextEpochPhase = 'stream' | 'query'

export interface KernelContextUsageSnapshot {
  estimatedTokens: number
  tokenPercent: number
  usableContextWindow: number
}

export interface BuildKernelContextEpochInput {
  sessionId: string
  phase: KernelContextEpochPhase
  turn?: LooseOptional<number>
  model: string
  messageCount: number
  availableToolNames: readonly string[]
  requestFingerprint?: unknown
  contextUsage: KernelContextUsageSnapshot
  createdAt?: number
}

export interface KernelContextEpoch {
  sessionId: string
  phase: KernelContextEpochPhase
  turn: Nullable<number>
  model: string
  messageCount: number
  availableToolNames: string[]
  requestFingerprint?: unknown
  contextUsage: KernelContextUsageSnapshot
  createdAt: number
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort((left, right) =>
    left.localeCompare(right)
  )
}

function normalizeLabel(value: string, fallback: string): string {
  return value.trim() || fallback
}

function normalizeOptionalNonNegativeInteger(value: LooseOptional<number>): Nullable<number> {
  if (!isPresent(value) || !Number.isFinite(value) || value < 0) {
    return null
  }
  return Math.floor(value)
}

function normalizeNonNegativeInteger(value: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }
  return Math.max(0, Math.floor(value))
}

function normalizePercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }
  return Math.min(100, Math.max(0, value))
}

export function buildKernelContextEpoch(input: BuildKernelContextEpochInput): KernelContextEpoch {
  const epoch: KernelContextEpoch = {
    sessionId: normalizeLabel(input.sessionId, 'unknown-session'),
    phase: input.phase,
    turn: normalizeOptionalNonNegativeInteger(input.turn),
    model: normalizeLabel(input.model, 'unknown-model'),
    messageCount: normalizeNonNegativeInteger(input.messageCount),
    availableToolNames: sortedUnique([...input.availableToolNames]),
    contextUsage: {
      estimatedTokens: normalizeNonNegativeInteger(input.contextUsage.estimatedTokens),
      tokenPercent: normalizePercent(input.contextUsage.tokenPercent),
      usableContextWindow: normalizeNonNegativeInteger(input.contextUsage.usableContextWindow),
    },
    createdAt: normalizeNonNegativeInteger(input.createdAt ?? Date.now()),
  }
  if (isPresent(input.requestFingerprint)) {
    epoch.requestFingerprint = input.requestFingerprint
  }
  return epoch
}

export function recordKernelContextEpochDiagnostic(
  reducer: ProviderTurnEventReducer,
  epoch: KernelContextEpoch
): void {
  reducer.apply({
    type: 'diagnostic',
    code: 'context-epoch',
    message: 'provider request context epoch recorded',
    details: {
      sessionId: epoch.sessionId,
      phase: epoch.phase,
      turn: epoch.turn,
      model: epoch.model,
      messageCount: epoch.messageCount,
      availableToolNames: epoch.availableToolNames,
      contextUsage: epoch.contextUsage,
      requestFingerprint: epoch.requestFingerprint,
      createdAt: epoch.createdAt,
    },
  })
}
