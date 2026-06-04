import type { ModelMessage } from 'ai'

import {
  detectAgentIntentSignals,
  extractLatestUserTextFromMessages,
  isLowSignalIntentText,
  normalizeIntentText,
} from '../IntentSignals'

import type { AgentIntentDomain, AgentIntentPlan, AgentRunPlanLedgerEntry } from './AgentRunPlan'
import { agentRunPlanLedgerFactory } from './AgentRunPlanLedger'

export interface PlanAgentIntentInput {
  messages: ModelMessage[]
}

class AgentIntentPlanner {
  public plan(input: PlanAgentIntentInput): AgentIntentPlan {
    const latestUserText = normalizeIntentText(
      extractLatestUserTextFromMessages(input.messages) ?? ''
    )
    if (isLowSignalIntentText(latestUserText)) {
      return this.createLowSignalIntent(latestUserText)
    }

    const signals = detectAgentIntentSignals(latestUserText)
    const domains: AgentIntentDomain[] = signals.domains.map((domain) => domain.id)

    const requiresWorkspaceEvidence =
      signals.requiresWorkspaceRead || signals.requiresMutation || signals.requiresVerification

    return {
      latestUserText,
      domains,
      complexity: this.resolveComplexity(domains),
      confidence: domains.includes('unknown') || domains.length === 0 ? 'low' : 'medium',
      requiresEvidence: requiresWorkspaceEvidence,
      requiresWorkspaceRead: requiresWorkspaceEvidence,
      requiresToolDiscovery: domains.length > 0,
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
    if (domains.length === 0) {
      return 'low'
    }
    return domains.length === 1 ? 'single-domain' : 'multi-domain'
  }
}

const agentIntentPlanner = new AgentIntentPlanner()

export { agentIntentPlanner, AgentIntentPlanner }
