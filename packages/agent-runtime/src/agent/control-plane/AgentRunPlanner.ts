import type { ModelMessage } from 'ai'

import { isEmpty } from '@velaros/core'
import type { RunProfileSelectionId } from '@velaros/core/types'

import {
  detectAgentIntentSignals,
  extractLatestUserTextFromMessages,
  isLowSignalIntentText,
  normalizeIntentText,
} from '../IntentSignals'

import type {
  AgentIntentDomain,
  AgentIntentPlan,
  AgentRunPlan,
  AgentRunPlanLedgerEntry,
  AgentRuntimePlan,
  CapabilityRunPlan,
  ContextRunPlan,
  RecoveryRunPlan,
  VerificationRunPlan,
} from './AgentRunPlan'
import { agentRunPlanLedgerFactory } from './AgentRunPlanLedger'
import { capabilityRunPlanner, type PlanCapabilityRunInput } from './CapabilityRunPlanner'
import {
  contextRunPlanner,
  promptRunPlanner,
  recoveryRunPlanner,
  type WorkspaceEvidenceSnapshot,
} from './RuntimeRunPlanner'

export interface PlanAgentIntentInput {
  messages: ModelMessage[]
}

class AgentIntentPlanner {
  public plan(input: PlanAgentIntentInput): AgentIntentPlan {
    const latestUserText = normalizeIntentText(
      extractLatestUserTextFromMessages(input.messages) ?? ''
    )
    if (isLowSignalIntentText(latestUserText)) return this.createLowSignalIntent(latestUserText)

    const signals = detectAgentIntentSignals(latestUserText)
    const domains: AgentIntentDomain[] = signals.domains.map((domain) => domain.id)
    const requiresWorkspaceEvidence =
      signals.requiresWorkspaceRead || signals.requiresMutation || signals.requiresVerification

    return {
      latestUserText,
      domains,
      complexity: this.resolveComplexity(domains),
      confidence: domains.includes('unknown') || isEmpty(domains) ? 'low' : 'medium',
      requiresEvidence: requiresWorkspaceEvidence,
      requiresWorkspaceRead: requiresWorkspaceEvidence,
      requiresToolDiscovery: !isEmpty(domains),
      requiresMutation: signals.requiresMutation,
      requiresVerification: signals.requiresVerification,
    }
  }

  public buildLedger(intent: AgentIntentPlan): AgentRunPlanLedgerEntry[] {
    return [
      agentRunPlanLedgerFactory.createEntry({
        source: 'intent',
        action: 'classify',
        reason: intent.requiresToolDiscovery
          ? 'latest user request requires capability planning'
          : 'latest user request does not require tool discovery',
        details: {
          domains: intent.domains,
          complexity: intent.complexity,
          confidence: intent.confidence,
        },
      }),
    ]
  }

  private createLowSignalIntent(latestUserText: string): AgentIntentPlan {
    return {
      latestUserText,
      domains: [],
      complexity: 'low',
      confidence: 'low',
      requiresEvidence: false,
      requiresWorkspaceRead: false,
      requiresToolDiscovery: false,
      requiresMutation: false,
      requiresVerification: false,
    }
  }

  private resolveComplexity(domains: readonly AgentIntentDomain[]): AgentIntentPlan['complexity'] {
    if (isEmpty(domains)) return 'low'
    return domains.length === 1 ? 'single-domain' : 'multi-domain'
  }
}

export interface BuildAgentRunPlanLedgerInput {
  intent: AgentIntentPlan
  context: ContextRunPlan
  capabilities: CapabilityRunPlan
  recovery: RecoveryRunPlan
  workspaceEvidenceSnapshot?: WorkspaceEvidenceSnapshot
}

class AgentRunPlanLedgerComposer {
  public build(input: BuildAgentRunPlanLedgerInput): AgentRunPlanLedgerEntry[] {
    return [
      ...agentIntentPlanner.buildLedger(input.intent),
      agentRunPlanLedgerFactory.createEntry({
        source: 'context',
        action: 'allocate-zones',
        reason: 'ContextOS zone allocation created for this turn',
        details: {
          contextWindow: input.context.contextWindow,
          usableContextWindow: input.context.usableContextWindow,
          toolSchemaCharBudget: input.context.toolSchemaCharBudget,
          toolSchemaBudgetScale: input.context.toolSchemaBudgetScale,
        },
      }),
      agentRunPlanLedgerFactory.createEntry({
        source: 'capability',
        action: input.capabilities.forcedToolChoice ? 'force-discovery' : 'resolve-resident-tools',
        reason: input.capabilities.forcedToolChoice
          ? 'capability planner selected a discovery tool'
          : 'capability planner resolved resident tools without forced discovery',
        details: {
          forcedToolChoice: input.capabilities.forcedToolChoice,
          requestedCategories: input.capabilities.requestedCategories,
          residentToolCount: input.capabilities.residentToolNames.length,
          droppedToolCount: input.capabilities.droppedToolNames.length,
          pageFaultCount: input.capabilities.pageFaults.length,
          pageFaults: input.capabilities.pageFaults,
        },
      }),
      ...(!isEmpty(input.capabilities.pageFaults)
        ? [
            agentRunPlanLedgerFactory.createEntry({
              source: 'recovery',
              action: `missing-capability-${input.recovery.missingCapability.action}`,
              reason: 'recovery planner selected a missing capability action',
              details: {
                action: input.recovery.missingCapability.action,
                pageFaults: input.capabilities.pageFaults,
              },
            }),
          ]
        : []),
      ...(input.recovery.staleEvidence.action === 'reread-workspace'
        ? [
            agentRunPlanLedgerFactory.createEntry({
              source: 'recovery',
              action: 'stale-evidence-reread-workspace',
              reason: 'workspace evidence is stale after later workspace changes',
              details: {
                action: input.recovery.staleEvidence.action,
                workspaceEvidenceSnapshot: input.workspaceEvidenceSnapshot,
              },
            }),
          ]
        : []),
    ]
  }
}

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
const agentIntentPlanner = new AgentIntentPlanner()
const agentRunPlanLedgerComposer = new AgentRunPlanLedgerComposer()

export {
  AgentIntentPlanner,
  agentIntentPlanner,
  AgentRunPlanComposer,
  agentRunPlanComposer,
  AgentRunPlanLedgerComposer,
  agentRunPlanLedgerComposer,
}
