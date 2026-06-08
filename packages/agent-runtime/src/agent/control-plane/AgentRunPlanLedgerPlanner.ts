import type {
  AgentIntentPlan,
  AgentRunPlanLedgerEntry,
  CapabilityRunPlan,
  ContextRunPlan,
  RecoveryRunPlan,
} from './AgentRunPlan'
import { agentRunPlanLedgerFactory } from './AgentRunPlanLedger'
import { agentIntentPlanner } from './IntentPlanner'
import type { WorkspaceEvidenceSnapshot } from './RecoveryRunPlanner'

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
      ...(!input.capabilities.pageFaults.isEmpty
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

const agentRunPlanLedgerComposer = new AgentRunPlanLedgerComposer()

export { agentRunPlanLedgerComposer, AgentRunPlanLedgerComposer }
