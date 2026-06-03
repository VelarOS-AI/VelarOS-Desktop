import type { ModelMessage } from 'ai'

import type { RunProfileSelectionId } from '@velaros/core/types'

import type { AgentRunPlan, AgentRuntimePlan } from './AgentRunPlan'
import { buildAgentRunPlanLedger } from './AgentRunPlanLedgerPlanner'
import { planCapabilityRun, type PlanCapabilityRunInput } from './CapabilityRunPlanner'
import { planContextRun } from './ContextRunPlanner'
import { planAgentIntent } from './IntentPlanner'
import { buildPromptRunPlan } from './PromptRunPlanner'
import { planRecoveryRun, type WorkspaceEvidenceSnapshot } from './RecoveryRunPlanner'
import { buildVerificationRunPlan } from './VerificationRunPlanner'

export interface BuildAgentRunPlanInput
  extends Omit<PlanCapabilityRunInput, 'messages' | 'runProfile' | 'toolSchemaCharBudget'> {
  history: ModelMessage[]
  roleRuntime: AgentRuntimePlan
  requestedRunProfile: RunProfileSelectionId
  workspaceEvidenceSnapshot?: WorkspaceEvidenceSnapshot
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
