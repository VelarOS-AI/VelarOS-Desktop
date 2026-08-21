import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceOptions,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
} from '@velaros-ai/agent/protocol'

import { rendererIpc } from '@/ipc'

export type ActiveContextGovernanceApplyData = Extract<
  Awaited<ReturnType<typeof rendererIpc.chat.applyActiveContextGovernance>>,
  { ok: true }
>['data']

export async function getChatContextRetrievalIndexDiagnostics(
  sessionId: string
): Promise<Nullable<ChatContextRetrievalIndexDiagnostics>> {
  const result = await rendererIpc.chat.getChatContextRetrievalIndexDiagnostics({
    sessionId,
  })
  return result.ok ? result.data : null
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
