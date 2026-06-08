import type { ModelMessage } from 'ai'

import type { RunProfileSelectionId } from '@velaros/core/types'

import type { AgentRunPlan, AgentRuntimePlan, VerificationRunPlan } from './AgentRunPlan'
import { agentRunPlanLedgerComposer } from './AgentRunPlanLedgerPlanner'
import { capabilityRunPlanner, type PlanCapabilityRunInput } from './CapabilityRunPlanner'
import { contextRunPlanner } from './ContextRunPlanner'
import { agentIntentPlanner } from './IntentPlanner'
import { promptRunPlanner } from './PromptRunPlanner'
import { recoveryRunPlanner, type WorkspaceEvidenceSnapshot } from './RecoveryRunPlanner'

export interface BuildVerificationRunPlanInput {
  requiresEvidence: boolean
  requiresWorkspaceRead: boolean
  requiresMutation: boolean
  requiresVerification: boolean
}

export interface BuildAgentRunPlanInput
  extends Omit<PlanCapabilityRunInput, 'messages' | 'runProfile' | 'toolSchemaCharBudget'> {
  history: ModelMessage[]
  roleRuntime: AgentRuntimePlan
  requestedRunProfile: RunProfileSelectionId
  workspaceEvidenceSnapshot?: WorkspaceEvidenceSnapshot
  toolSchemaBudgetScale?: number
}

class AgentRunPlanComposer {
  public buildVerification(input: BuildVerificationRunPlanInput): VerificationRunPlan {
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

  public build(input: BuildAgentRunPlanInput): AgentRunPlan {
    const intent = agentIntentPlanner.plan({ messages: input.history })
    const context = contextRunPlanner.plan({
      model: input.roleRuntime.model,
      contextWindow: input.roleRuntime.contextWindow,
      toolSchemaChars: input.toolSchemaChars,
      toolSchemaBudgetScale: input.toolSchemaBudgetScale,
    })
    const capabilities = capabilityRunPlanner.plan({
      ...input,
      messages: input.history,
      runProfile: input.roleRuntime.runProfile,
      toolSchemaCharBudget: context.toolSchemaCharBudget,
    })
    const recovery = recoveryRunPlanner.plan({
      forcedToolChoice: capabilities.forcedToolChoice,
      pageFaults: capabilities.pageFaults,
      requiresWorkspaceEvidence: intent.requiresWorkspaceRead,
      workspaceEvidenceSnapshot: input.workspaceEvidenceSnapshot,
    })
    const prompt = promptRunPlanner.build({
      runProfile: input.roleRuntime.runProfile,
      bootstrapReminder: capabilities.bootstrapReminder,
      pageFaults: capabilities.pageFaults,
      recovery,
    })
    const verification = this.buildVerification(intent)
    const ledger = agentRunPlanLedgerComposer.build({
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
}

const agentRunPlanComposer = new AgentRunPlanComposer()

export { agentRunPlanComposer, AgentRunPlanComposer }
