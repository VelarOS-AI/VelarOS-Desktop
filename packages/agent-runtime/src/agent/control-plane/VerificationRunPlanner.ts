import type { VerificationRunPlan } from './AgentRunPlan'

interface BuildVerificationRunPlanInput {
  requiresEvidence: boolean
  requiresWorkspaceRead: boolean
  requiresMutation: boolean
  requiresVerification: boolean
}

function buildVerificationRunPlan(input: BuildVerificationRunPlanInput): VerificationRunPlan {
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

export { buildVerificationRunPlan }
export type { BuildVerificationRunPlanInput }
