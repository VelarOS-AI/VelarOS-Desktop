import {
  contextDegradeStaircaseLength,
  resolveContextDegradeAction,
} from '../ContextDegradeLadder'

import type { RecoveryRunPlan } from './AgentRunPlan'

export interface PlanRecoveryRunInput {
  forcedToolChoice?: { type: 'tool'; toolName: string } | undefined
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
      action: 'discover',
    },
    staleEvidence: {
      action: 'none',
    },
  }
}

export { planRecoveryRun }
