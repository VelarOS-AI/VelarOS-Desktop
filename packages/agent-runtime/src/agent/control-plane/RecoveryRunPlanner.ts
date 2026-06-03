import {
  contextDegradeStaircaseLength,
  resolveContextDegradeAction,
} from '../ContextDegradeLadder'

import type { RecoveryRunPlan, ToolPageFault } from './AgentRunPlan'

export interface PlanRecoveryRunInput {
  forcedToolChoice?: { type: 'tool'; toolName: string } | undefined
  pageFaults?: readonly ToolPageFault[]
  requiresWorkspaceEvidence?: boolean
  workspaceEvidenceSnapshot?: WorkspaceEvidenceSnapshot
}

export interface WorkspaceEvidenceSnapshot {
  hasWorkspaceInspection: boolean
  needsChangeInspection: boolean
}

function resolveMissingCapabilityAction(
  pageFaults: readonly ToolPageFault[] = []
): RecoveryRunPlan['missingCapability']['action'] {
  if (pageFaults.some((fault) => fault.recoveryHint === 'stop')) {
    return 'stop'
  }

  if (pageFaults.some((fault) => fault.recoveryHint === 'request-user-action')) {
    return 'request-user-action'
  }

  if (pageFaults.some((fault) => fault.recoveryHint === 'request-approval')) {
    return 'request-user-action'
  }

  if (pageFaults.some((fault) => fault.recoveryHint === 'page-out-other-tools')) {
    return 'discover'
  }

  return 'discover'
}

function resolveStaleEvidenceAction(input: {
  requiresWorkspaceEvidence?: boolean
  workspaceEvidenceSnapshot?: WorkspaceEvidenceSnapshot
}): RecoveryRunPlan['staleEvidence']['action'] {
  if (!input.requiresWorkspaceEvidence || !input.workspaceEvidenceSnapshot?.hasWorkspaceInspection) {
    return 'none'
  }

  return input.workspaceEvidenceSnapshot.needsChangeInspection ? 'reread-workspace' : 'none'
}

function planRecoveryRun(input: PlanRecoveryRunInput): RecoveryRunPlan {
  const forced = Boolean(input.forcedToolChoice)
  return {
    ignoredToolChoice: forced
      ? {
          enabled: true,
          maxRetries: 1,
          fallbackReminderId: 'tool-space-bootstrap-ignored-tool-choice',
        }
      : {
          enabled: false,
          maxRetries: 0,
        },
    contextOverflow: {
      ladder: Array.from({ length: contextDegradeStaircaseLength('solo') }, (_value, index) =>
        resolveContextDegradeAction('solo', index)
      ),
    },
    missingCapability: {
      action: resolveMissingCapabilityAction(input.pageFaults),
    },
    staleEvidence: {
      action: resolveStaleEvidenceAction(input),
    },
  }
}

function resolveRecoveryContextOverflowAction(
  recovery: RecoveryRunPlan,
  attempt: number
): RecoveryRunPlan['contextOverflow']['ladder'][number] {
  const ladder = recovery.contextOverflow.ladder
  const index = Math.max(0, Math.floor(attempt))

  return ladder[index] ?? ladder[ladder.length - 1] ?? { kind: 'surrender', level: 1 }
}

export { planRecoveryRun, resolveRecoveryContextOverflowAction }
