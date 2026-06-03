import type { ModelMessage } from 'ai'

import type { RunProfileSelectionId } from '@velaros/core/types'

import type {
  AgentRunPlan,
  AgentRuntimePlan,
  VerificationRunPlan,
} from './AgentRunPlan'
import { buildAgentRunPlanLedger } from './AgentRunPlanLedgerPlanner'
import { planCapabilityRun, type PlanCapabilityRunInput } from './CapabilityRunPlanner'
import { planContextRun } from './ContextRunPlanner'
import { planAgentIntent } from './IntentPlanner'
import { buildPromptRunPlan } from './PromptRunPlanner'
import { planRecoveryRun, type WorkspaceEvidenceSnapshot } from './RecoveryRunPlanner'

export interface BuildAgentRunPlanInput
  extends Omit<PlanCapabilityRunInput, 'messages' | 'runProfile' | 'toolSchemaCharBudget'> {
  history: ModelMessage[]
  roleRuntime: AgentRuntimePlan
  requestedRunProfile: RunProfileSelectionId
  workspaceEvidenceSnapshot?: WorkspaceEvidenceSnapshot
}

function buildVerificationRunPlan(input: {
  requiresEvidence: boolean
  requiresWorkspaceRead: boolean
  requiresMutation: boolean
  requiresVerification: boolean
}): VerificationRunPlan {
  const minimumActions: VerificationRunPlan['minimumActions'] = []
  if (input.requiresWorkspaceRead) {
    minimumActions.push('read-workspace')
  }
  if (input.requiresMutation) {
    minimumActions.push('inspect-diff')
  }
  if (input.requiresVerification) {
    minimumActions.push('run-targeted-tests')
  }

  return {
    evidenceRequired: input.requiresEvidence,
    minimumActions,
    finishingGate: input.requiresVerification ? 'auto-verify' : 'none',
  }
}

function buildAgentRunPlan(input: BuildAgentRunPlanInput): AgentRunPlan {
  const intent = planAgentIntent({ messages: input.history })
  const context = planContextRun({
    model: input.roleRuntime.model,
    contextWindow: input.roleRuntime.contextWindow,
    toolSchemaChars: input.toolSchemaChars,
  })
  const capabilities = planCapabilityRun({
    ...input,
    messages: input.history,
    runProfile: input.roleRuntime.runProfile,
    toolSchemaCharBudget: context.toolSchemaCharBudget,
  })
  const recovery = planRecoveryRun({
    forcedToolChoice: capabilities.forcedToolChoice,
    pageFaults: capabilities.pageFaults,
    requiresWorkspaceEvidence: intent.requiresWorkspaceRead,
    workspaceEvidenceSnapshot: input.workspaceEvidenceSnapshot,
  })
  const prompt = buildPromptRunPlan({
    runProfile: input.roleRuntime.runProfile,
    bootstrapReminder: capabilities.bootstrapReminder,
    pageFaults: capabilities.pageFaults,
    recovery,
  })
  const verification = buildVerificationRunPlan(intent)
  const ledger = buildAgentRunPlanLedger({
    intent,
    context,
    capabilities,
    recovery,
    workspaceEvidenceSnapshot: input.workspaceEvidenceSnapshot,
  })

  return {
    id: `agent-run-plan:${input.turn}`,
    turn: input.turn,
    intent,
    runtime: input.roleRuntime,
    capabilities,
    context,
    prompt,
    recovery,
    verification,
    ledger,
  }
}

export { buildAgentRunPlan }
