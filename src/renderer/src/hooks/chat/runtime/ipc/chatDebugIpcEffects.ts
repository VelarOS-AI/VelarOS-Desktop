import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceOptions,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
  ChatWorkspaceCrewDebugScope,
  ChatWorkspaceCrewEnvelopeRetryRequest,
  ChatWorkspaceCrewInstanceCancelRequest,
  ChatWorkspaceCrewSessionClearRequest,
  ChatWorkspaceCrewSessionReconcileRequest,
} from '@velaros/core/types'

import { rendererIpc } from '@/ipc'

export type ActiveContextGovernanceApplyData = Extract<
  Awaited<ReturnType<typeof rendererIpc.chat.applyActiveContextGovernance>>,
  { ok: true }
>['data']

export async function getChatContextRetrievalIndexDiagnostics(
  sessionId: string,
  workspaceContextId?: LooseOptional<string>
): Promise<Nullable<ChatContextRetrievalIndexDiagnostics>> {
  const result = await rendererIpc.chat.getChatContextRetrievalIndexDiagnostics({
    sessionId,
    workspaceContextId,
  })
  return result.ok ? result.data : null
}

export async function getWorkspaceCrewDebugSnapshot(
  sessionId: string,
  selectedScope: ChatWorkspaceCrewDebugScope = { kind: 'crew' }
): Promise<Nullable<Record<string, unknown>>> {
  const result = await rendererIpc.chat.getWorkspaceCrewDebugSnapshot({
    sessionId,
    selectedScope: selectedScope ?? { kind: 'crew' },
  })
  return result.ok ? result.data : null
}

export async function cancelWorkspaceCrewInstance(
  request: ChatWorkspaceCrewInstanceCancelRequest
): Promise<boolean> {
  const result = await rendererIpc.chat.cancelWorkspaceCrewInstance(request)
  return result.ok
}

export async function retryWorkspaceCrewEnvelope(
  request: ChatWorkspaceCrewEnvelopeRetryRequest
): Promise<Nullable<Record<string, unknown>>> {
  const result = await rendererIpc.chat.retryWorkspaceCrewEnvelope(request)
  return result.ok ? result.data : null
}

export async function reconcileWorkspaceCrewSession(
  request: ChatWorkspaceCrewSessionReconcileRequest
): Promise<boolean> {
  const result = await rendererIpc.chat.reconcileWorkspaceCrewSession(request)
  return result.ok
}

export async function clearWorkspaceCrewSession(
  request: ChatWorkspaceCrewSessionClearRequest
): Promise<boolean> {
  const result = await rendererIpc.chat.clearWorkspaceCrewSession(request)
  return result.ok
}

export async function assessActiveContextGovernance(
  sessionId: string,
  options?: ActiveContextGovernanceOptions
): Promise<Nullable<ActiveContextGovernanceReport>> {
  const result = await rendererIpc.chat.assessActiveContextGovernance({ sessionId, options })
  return result.ok ? result.data : null
}

export async function applyActiveContextGovernance(input: {
  sessionId: string
  suggestion: ActiveContextGovernanceSuggestion
  decision: ActiveContextGovernanceDecision
  options?: ActiveContextGovernanceOptions
}): Promise<
  | { ok: true; data: ActiveContextGovernanceApplyData }
  | { ok: false; report: Nullable<ActiveContextGovernanceReport> }
> {
  const result = await rendererIpc.chat.applyActiveContextGovernance({
    sessionId: input.sessionId,
    suggestionId: input.suggestion.id,
    artifactId: input.suggestion.artifactId,
    action: input.suggestion.action,
    decision: input.decision,
    options: input.options,
  })

  if (result.ok) return { ok: true, data: result.data }

  return { ok: false, report: await assessActiveContextGovernance(input.sessionId, input.options) }
}
