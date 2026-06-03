import type { ModelMessage } from 'ai'

import {
  detectAgentIntentSignals,
  isLowSignalIntentText,
  normalizeIntentText,
} from '../IntentSignals'

import type { AgentIntentDomain, AgentIntentPlan, AgentRunPlanLedgerEntry } from './AgentRunPlan'
import { createAgentRunPlanLedgerEntry } from './AgentRunPlanLedger'

export interface PlanAgentIntentInput {
  messages: ModelMessage[]
}

function extractLatestUserText(messages: readonly ModelMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'user') {
      continue
    }

    if (typeof message.content === 'string') {
      return message.content
    }

    if (Array.isArray(message.content)) {
      return message.content
        .map((part) =>
          part && typeof part === 'object' && 'text' in part && typeof part.text === 'string'
            ? part.text
            : ''
        )
        .join('\n')
    }
  }

  return ''
}

function createLowSignalIntent(latestUserText: string): AgentIntentPlan {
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

function resolveComplexity(domains: readonly AgentIntentDomain[]): AgentIntentPlan['complexity'] {
  if (domains.length === 0) {
    return 'low'
  }
  return domains.length === 1 ? 'single-domain' : 'multi-domain'
}

function planAgentIntent(input: PlanAgentIntentInput): AgentIntentPlan {
  const latestUserText = normalizeIntentText(extractLatestUserText(input.messages))
  if (isLowSignalIntentText(latestUserText)) {
    return createLowSignalIntent(latestUserText)
  }

  const signals = detectAgentIntentSignals(latestUserText)
  const domains: AgentIntentDomain[] = signals.domains.map((domain) => domain.id)

  const requiresWorkspaceEvidence =
    signals.requiresWorkspaceRead || signals.requiresMutation || signals.requiresVerification

  return {
    latestUserText,
    domains,
    complexity: resolveComplexity(domains),
    confidence: domains.includes('unknown') || domains.length === 0 ? 'low' : 'medium',
    requiresEvidence: requiresWorkspaceEvidence,
    requiresWorkspaceRead: requiresWorkspaceEvidence,
    requiresToolDiscovery: domains.length > 0,
    requiresMutation: signals.requiresMutation,
    requiresVerification: signals.requiresVerification,
  }
}

function buildIntentLedger(intent: AgentIntentPlan): AgentRunPlanLedgerEntry[] {
  return [
    createAgentRunPlanLedgerEntry({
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

export { buildIntentLedger, planAgentIntent }
