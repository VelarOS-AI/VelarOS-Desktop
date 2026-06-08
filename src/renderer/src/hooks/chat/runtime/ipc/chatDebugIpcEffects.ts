import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
} from '@velaros/core/types'

import { rendererIpc } from '@/ipc'

export type ActiveContextGovernanceApplyData = Extract<
  Awaited<ReturnType<typeof rendererIpc.chat.applyActiveContextGovernance>>,
  { ok: true }
>['data']

export async function getChatContextRetrievalIndexDiagnostics(
  sessionId: string
): Promise<Nullable<ChatContextRetrievalIndexDiagnostics>> {
  const result = await rendererIpc.chat.getChatContextRetrievalIndexDiagnostics(sessionId)
  return result.ok ? result.data : null
}

export async function assessActiveContextGovernance(
  sessionId: string
): Promise<Nullable<ActiveContextGovernanceReport>> {
  const result = await rendererIpc.chat.assessActiveContextGovernance({ sessionId })
  return result.ok ? result.data : null
}

export async function applyActiveContextGovernance(input: {
  sessionId: string
  suggestion: ActiveContextGovernanceSuggestion
  decision: ActiveContextGovernanceDecision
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
  })

  if (result.ok) {
    return { ok: true, data: result.data }
  }

  return { ok: false, report: await assessActiveContextGovernance(input.sessionId) }
}
