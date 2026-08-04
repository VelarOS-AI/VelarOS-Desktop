export interface NativeExecutionEvidence {
  readonly status: 'ok' | 'error' | 'aborted'
  readonly provider: string
  readonly model: string
}

export interface AcceptanceCriterion {
  readonly id: string
  readonly gate: boolean
  readonly outcome: 'pass' | 'fail' | 'unknown'
}

export interface EvaluationReport {
  readonly passed: boolean
  readonly provider: string
  readonly model: string
  readonly nativeStatus: NativeExecutionEvidence['status']
  readonly failureClass: 'execution-alignment' | 'product-outcome' | null
}

export function buildEvaluationReport(input: {
  readonly selectedProvider: string
  readonly selectedModel: string
  readonly nativeExecution: NativeExecutionEvidence
  readonly criteria: readonly AcceptanceCriterion[]
}): EvaluationReport {
  const acceptancePassed = input.criteria
    .filter((criterion) => criterion.gate)
    .every((criterion) => criterion.outcome === 'pass')

  return {
    passed: acceptancePassed,
    provider: input.selectedProvider,
    model: input.selectedModel,
    nativeStatus: input.nativeExecution.status,
    failureClass: acceptancePassed ? null : 'product-outcome',
  }
}
