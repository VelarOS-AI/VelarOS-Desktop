import type { StreamDiagnostics } from './types'

export interface EmptyStreamContextPressure {
  percent: number
  usableContextWindow: number
}

export function shouldRecoverEmptyStreamAsContextPressure(
  diagnostics: StreamDiagnostics,
  contextPressure?: EmptyStreamContextPressure
): boolean {
  const outputTokens = diagnostics.outputTokens ?? 0
  if (outputTokens > 2) return false

  const usableContextWindow = contextPressure?.usableContextWindow
  if (
    isFiniteNumber(diagnostics.inputTokens) && isFiniteNumber(usableContextWindow) && usableContextWindow > 0
  ) return (diagnostics.inputTokens / usableContextWindow) * 100 >= 85

  const percent = contextPressure?.percent
  return isFiniteNumber(percent) && percent >= 85
}
