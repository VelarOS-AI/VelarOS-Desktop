import type {
  ExecutionStatus,
  SelfIterationTaskRunnerDispatch,
  SelfIterationTaskRunnerExecution,
  SessionPermissionApprovalMode,
} from '@shared/types'

const DefaultSelfIterationRunnerTimeoutMs = 30 * 60 * 1000
const MaxSelfIterationRunnerTextPreviewChars = 6_000

function nowIso(): string {
  return new Date().toISOString()
}

function trimSelfIterationRunnerTextPreview(text: string): Nullable<string> {
  const normalized = text.trim()
  if (!normalized) {
    return null
  }

  return normalized.length > MaxSelfIterationRunnerTextPreviewChars
    ? `${normalized.slice(0, MaxSelfIterationRunnerTextPreviewChars)}\n...[truncated]`
    : normalized
}

function mapExecutionStatus(status: ExecutionStatus): SelfIterationTaskRunnerExecution['status'] {
  switch (status) {
    case 'completed':
      return 'completed'
    case 'failed':
      return 'failed'
    case 'aborted':
      return 'aborted'
    case 'awaiting_input':
      return 'awaiting-input'
    case 'awaiting_confirmation':
      return 'awaiting-confirmation'
    case 'pending':
    case 'running':
      return 'running'
  }
}

function resolveSelfIterationRunnerPermissionApprovalMode(
  dispatch: SelfIterationTaskRunnerDispatch
): SessionPermissionApprovalMode {
  return dispatch.permissionProfile?.approvalMode === 'full-access' ? 'full-access' : 'low-risk'
}

function resolveSelfIterationRunnerOrchestratorMode(
  dispatch: SelfIterationTaskRunnerDispatch
): 'off' | 'on' {
  const profile = dispatch.executionProfile
  return profile?.agentMode === 'team' || profile?.orchestratorMode === 'on' ? 'on' : 'off'
}

function buildSkippedRunnerExecution(
  dispatch: SelfIterationTaskRunnerDispatch,
  status: Extract<SelfIterationTaskRunnerExecution['status'], 'not-required' | 'blocked'>,
  nextActions: string[]
): SelfIterationTaskRunnerExecution {
  const generatedAt = nowIso()
  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationTaskRunnerExecution',
    generatedAt,
    taskId: dispatch.taskId,
    runId: dispatch.runId,
    sessionId: dispatch.sessionId,
    status,
    dispatchStatus: dispatch.status,
    executionId: null,
    startedAt: null,
    completedAt: generatedAt,
    textPreview: null,
    eventCounts: {},
    error:
      status === 'blocked' ? (dispatch.blockingReasons[0] ?? 'Runner dispatch is blocked.') : null,
    nextActions,
  }
}

export {
  buildSkippedRunnerExecution,
  DefaultSelfIterationRunnerTimeoutMs,
  mapExecutionStatus,
  nowIso,
  resolveSelfIterationRunnerOrchestratorMode,
  resolveSelfIterationRunnerPermissionApprovalMode,
  trimSelfIterationRunnerTextPreview,
}
