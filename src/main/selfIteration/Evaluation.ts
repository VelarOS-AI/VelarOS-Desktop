import { readStringScalar } from '@velaros/core/utils/unknownJsonRecord'

import type {
  SelfIterationTaskEvaluation,
  SelfIterationTaskEvaluationCategory,
  SelfIterationTaskQualityEvidence,
  SelfIterationTaskRunnerDispatch,
  SelfIterationTaskRunnerExecution,
} from '@shared/types'

function nowIso(): string {
  return new Date().toISOString()
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter((value) => !value.isBlank))]
}

function lowerText(value: Nullable<string>): string {
  return value?.toLowerCase() ?? ''
}

function getPrimaryQualityFailureCategory(
  qualityEvidence: SelfIterationTaskQualityEvidence
): Nullable<string> {
  return readStringScalar(qualityEvidence.qualityAssessment?.primaryFailureCategory)
}

function mapQualityFailureCategory(
  category: Nullable<string>
): SelfIterationTaskEvaluationCategory {
  switch (category) {
    case 'test':
      return 'test-failure'
    case 'architecture':
    case 'typecheck':
    case 'migration':
      return 'implementation-failure'
    case 'runner':
    case 'command':
      return 'tool-failure'
    case 'timeout':
      return 'runtime-issue'
    case 'documentation':
      return 'documentation-gap'
    case 'dependency':
    case 'bail':
    case 'skipped':
      return 'quality-evidence-missing'
    default:
      return 'unknown'
  }
}

function classifyRunnerFailure(
  runnerExecution: SelfIterationTaskRunnerExecution
): SelfIterationTaskEvaluationCategory {
  const errorText = lowerText(runnerExecution.error)
  if (/permission|denied|unauthorized|forbidden|确认|拒绝|权限/.test(errorText)) {
    return 'permission-blocked'
  }
  if (/timeout|timed out|超时|abort/.test(errorText)) {
    return 'runtime-issue'
  }
  if (/tool|command|spawn|exec|shell/.test(errorText)) {
    return 'tool-failure'
  }
  if (/prompt|instruction|developer context/.test(errorText)) {
    return 'prompt-issue'
  }

  return 'internal-runner-failure'
}

function defaultActionsForCategory(
  category: SelfIterationTaskEvaluationCategory,
  dispatch: SelfIterationTaskRunnerDispatch
): string[] {
  switch (category) {
    case 'none':
      return []
    case 'quality-evidence-missing':
    case 'quality-evidence-stale':
      return [
        `Run quality gate: ${dispatch.qualityCommand}.`,
        'Refresh task status after the new quality report is available.',
      ]
    case 'test-failure':
      return [
        'Inspect failed test cases and suite logs before changing implementation.',
        'Re-run the failed suite before running the changed-files quality gate again.',
      ]
    case 'implementation-failure':
      return [
        'Fix the implementation contract reported by typecheck, architecture, or migration diagnostics.',
        'Keep the repair scoped to the failing suite before broad validation.',
      ]
    case 'tool-failure':
      return [
        'Inspect tool or command logs and fix the execution path before treating this as a product bug.',
      ]
    case 'permission-blocked':
      return [
        'Resolve the missing permission or confirmation, then resume or retry the internal task.',
      ]
    case 'runtime-issue':
      return [
        'Inspect timeout, process, or runtime logs and retry with a smaller task if needed.',
      ]
    case 'documentation-gap':
      return [
        'Regenerate or update the required documentation/artifacts, then rerun the quality gate.',
      ]
    case 'prompt-issue':
      return [
        'Narrow the internal runner objective and clarify required evidence before retrying.',
      ]
    case 'internal-runner-failure':
    case 'unknown':
      return [
        'Inspect runner execution evidence and classify the failure before launching another repair pass.',
      ]
  }
}

function buildSignals(
  runnerExecution: SelfIterationTaskRunnerExecution,
  qualityEvidence: SelfIterationTaskQualityEvidence
): string[] {
  const qualityCategory = getPrimaryQualityFailureCategory(qualityEvidence)
  return unique([
    `runner.status=${runnerExecution.status}`,
    `runner.dispatchStatus=${runnerExecution.dispatchStatus}`,
    `quality.status=${qualityEvidence.status}`,
    `quality.isFreshForRunner=${qualityEvidence.isFreshForRunner}`,
    `quality.qualityStatus=${qualityEvidence.qualityStatus ?? 'unknown'}`,
    qualityCategory ? `quality.primaryFailureCategory=${qualityCategory}` : '',
    qualityEvidence.qualityRunId ? `quality.runId=${qualityEvidence.qualityRunId}` : '',
  ])
}

function buildSummary(
  outcome: SelfIterationTaskEvaluation['outcome'],
  category: SelfIterationTaskEvaluationCategory,
  qualityEvidence: SelfIterationTaskQualityEvidence
): string {
  if (outcome === 'passed') {
    return `Internal runner completed and quality gate passed (${qualityEvidence.qualityRunId ?? 'latest quality run'}).`
  }

  if (category === 'quality-evidence-missing' || category === 'quality-evidence-stale') {
    return qualityEvidence.freshnessReason
  }

  if (qualityEvidence.qualityStatus && qualityEvidence.qualityStatus !== 'passed') {
    return `Quality gate is ${qualityEvidence.qualityStatus}; primary category: ${getPrimaryQualityFailureCategory(qualityEvidence) ?? 'unknown'}.`
  }

  return `Task requires follow-up; primary category: ${category}.`
}

function evaluateSelfIterationTaskResult(
  dispatch: SelfIterationTaskRunnerDispatch,
  runnerExecution: SelfIterationTaskRunnerExecution,
  qualityEvidence: SelfIterationTaskQualityEvidence
): SelfIterationTaskEvaluation {
  let outcome: SelfIterationTaskEvaluation['outcome']
  let primaryCategory: SelfIterationTaskEvaluationCategory
  let confidence: SelfIterationTaskEvaluation['confidence']

  if (runnerExecution.status === 'completed') {
    if (qualityEvidence.status === 'missing') {
      outcome = 'blocked'
      primaryCategory = 'quality-evidence-missing'
      confidence = 'high'
    } else if (qualityEvidence.status === 'stale') {
      outcome = 'blocked'
      primaryCategory = 'quality-evidence-stale'
      confidence = 'high'
    } else if (qualityEvidence.qualityStatus === 'passed') {
      outcome = 'passed'
      primaryCategory = 'none'
      confidence = 'high'
    } else {
      outcome = 'needs-repair'
      primaryCategory = mapQualityFailureCategory(
        getPrimaryQualityFailureCategory(qualityEvidence)
      )
      confidence = primaryCategory === 'unknown' ? 'medium' : 'high'
    }
  } else if (
    runnerExecution.status === 'awaiting-confirmation' ||
    runnerExecution.status === 'awaiting-input' ||
    runnerExecution.status === 'blocked'
  ) {
    outcome = 'blocked'
    primaryCategory =
      runnerExecution.status === 'blocked' ? 'internal-runner-failure' : 'permission-blocked'
    confidence = 'high'
  } else {
    outcome = 'needs-repair'
    primaryCategory = classifyRunnerFailure(runnerExecution)
    confidence = primaryCategory === 'internal-runner-failure' ? 'medium' : 'high'
  }

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationTaskEvaluation',
    generatedAt: nowIso(),
    taskId: dispatch.taskId,
    runId: dispatch.runId,
    outcome,
    primaryCategory,
    confidence,
    summary: buildSummary(outcome, primaryCategory, qualityEvidence),
    signals: buildSignals(runnerExecution, qualityEvidence),
    nextActions: unique([
      ...qualityEvidence.nextActions,
      ...runnerExecution.nextActions,
      ...defaultActionsForCategory(primaryCategory, dispatch),
    ]),
  }
}

export { evaluateSelfIterationTaskResult }
