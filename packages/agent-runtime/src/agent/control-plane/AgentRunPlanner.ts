import type { ModelMessage } from 'ai'

import type { RunProfileId, RunProfileSelectionId } from '@velaros/core/types'

import { RunProfileDefinitions } from '../RunProfile'

import type { AgentRunPlan, AgentRuntimePlan, PromptRunPlan, VerificationRunPlan } from './AgentRunPlan'
import { createAgentRunPlanLedgerEntry } from './AgentRunPlanLedger'
import { planCapabilityRun, type PlanCapabilityRunInput } from './CapabilityRunPlanner'
import { planContextRun } from './ContextRunPlanner'
import { buildIntentLedger, planAgentIntent } from './IntentPlanner'
import { planRecoveryRun } from './RecoveryRunPlanner'

export interface BuildAgentRunPlanInput
  extends Omit<PlanCapabilityRunInput, 'messages' | 'runProfile' | 'toolSchemaCharBudget'> {
  history: ModelMessage[]
  roleRuntime: AgentRuntimePlan
  requestedRunProfile: RunProfileSelectionId
}

function buildPromptRunPlan(input: {
  runProfile: RunProfileId
  bootstrapReminder?: string
}): PromptRunPlan {
  const runProfileDefinition = RunProfileDefinitions[input.runProfile]
  const maxSystemPromptChars = runProfileDefinition.budget.maxSystemPromptChars
  const prompt: PromptRunPlan = {
    runProfile: input.runProfile,
    internalReminders: input.bootstrapReminder
      ? [
          {
            id: 'tool-space-bootstrap-before-model',
            phase: 'before-model',
            reason: 'capability planner requires tool-space discovery',
            text: input.bootstrapReminder,
            dedupeKey: 'tool-space-bootstrap',
          },
        ]
      : [],
  }

  if (typeof maxSystemPromptChars === 'number' && Number.isFinite(maxSystemPromptChars)) {
    prompt.promptBudget = {
      profile: input.runProfile,
      maxChars: maxSystemPromptChars,
    }
  }

  return prompt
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
  const prompt = buildPromptRunPlan({
    runProfile: input.roleRuntime.runProfile,
    bootstrapReminder: capabilities.bootstrapReminder,
  })
  const recovery = planRecoveryRun({ forcedToolChoice: capabilities.forcedToolChoice })
  const verification = buildVerificationRunPlan(intent)
  const ledger = [
    ...buildIntentLedger(intent),
    createAgentRunPlanLedgerEntry({
      source: 'context',
      action: 'allocate-zones',
      reason: 'ContextOS zone allocation created for this turn',
      details: {
        contextWindow: context.contextWindow,
        usableContextWindow: context.usableContextWindow,
        toolSchemaCharBudget: context.toolSchemaCharBudget,
      },
    }),
    createAgentRunPlanLedgerEntry({
      source: 'capability',
      action: capabilities.forcedToolChoice ? 'force-discovery' : 'resolve-resident-tools',
      reason: capabilities.forcedToolChoice
        ? 'capability planner selected a discovery tool'
        : 'capability planner resolved resident tools without forced discovery',
      details: {
        forcedToolChoice: capabilities.forcedToolChoice,
        requestedCategories: capabilities.requestedCategories,
        residentToolCount: capabilities.residentToolNames.length,
        droppedToolCount: capabilities.droppedToolNames.length,
        pageFaultCount: capabilities.pageFaults.length,
        pageFaults: capabilities.pageFaults,
      },
    }),
  ]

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
