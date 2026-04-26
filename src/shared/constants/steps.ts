export const MinExecutionStepCount = 1
export const MaxExecutionStepCount = 100

export function normalizeExecutionStepCount(
  value: number | null | undefined,
  fallback: number
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return clampExecutionStepCount(fallback)
  }

  return clampExecutionStepCount(value)
}

export function clampExecutionStepCount(value: number): number {
  return Math.min(
    MaxExecutionStepCount,
    Math.max(MinExecutionStepCount, Math.round(value))
  )
}
