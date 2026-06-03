import type { AgentRunPlanLedgerEntry, AgentRunPlanLedgerSource } from './AgentRunPlan'

let nextLedgerEntryId = 0

function createAgentRunPlanLedgerEntry(input: {
  source: AgentRunPlanLedgerSource
  action: string
  reason: string
  details?: Record<string, unknown>
}): AgentRunPlanLedgerEntry {
  nextLedgerEntryId += 1
  const entry: AgentRunPlanLedgerEntry = {
    id: `${input.source}:${input.action}:${nextLedgerEntryId}`,
    source: input.source,
    action: input.action,
    reason: input.reason,
  }

  if (input.details) {
    entry.details = input.details
  }

  return entry
}

export { createAgentRunPlanLedgerEntry }
