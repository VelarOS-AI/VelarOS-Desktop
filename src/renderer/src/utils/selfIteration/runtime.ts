export function isSelfIterationTargetRuntime(): boolean {
  return Boolean(window.api?.isSelfIterationTarget)
}
