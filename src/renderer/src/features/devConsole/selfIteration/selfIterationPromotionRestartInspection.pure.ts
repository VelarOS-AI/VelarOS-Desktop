import { AppError } from '@shared/error'
import type {
  SelfIterationTargetDiagnostic,
  SelfIterationTargetRuntimeSnapshot,
} from '@shared/types'

export function assertSelfIterationPromotionRestartInspectionOk(input: {
  restartSnapshot: Nullable<SelfIterationTargetRuntimeSnapshot>
  diagnosticAfterRestart: Nullable<SelfIterationTargetDiagnostic>
}): void {
  const { restartSnapshot, diagnosticAfterRestart } = input

  if (restartSnapshot?.error) {
    throw new AppError(
      'VALIDATION',
      `Cannot promote because target restart inspection failed: ${restartSnapshot.error}`
    )
  }
  const restartRuntimeErrors = restartSnapshot?.runtimeErrors
  if (restartRuntimeErrors && !restartRuntimeErrors.isEmpty) {
    throw new AppError(
      'VALIDATION',
      `Cannot promote because target restart reported runtime errors: ${restartRuntimeErrors
        .map((entry) => entry.message)
        .slice(0, 3)
        .join('; ')}`
    )
  }
  if (diagnosticAfterRestart?.health !== 'healthy') {
    throw new AppError(
      'VALIDATION',
      `Cannot promote because target health is ${diagnosticAfterRestart?.health ?? 'unknown'}.`
    )
  }
}
