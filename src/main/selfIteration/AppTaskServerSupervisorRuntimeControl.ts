import type {
  SelfIterationSupervisorApprovalDecision,
  SelfIterationSupervisorControlResult,
} from '@shared/types'

import {
  type SelfIterationSupervisorRuntimeDelivery,
  summarizeRuntimeExecution,
} from './AppTaskServerRuntimeDelivery'

function resolveSupervisorRuntimeControlDelivery(
  runtimeDelivery: SelfIterationSupervisorRuntimeDelivery
): SelfIterationSupervisorControlResult['delivery'] {
  return runtimeDelivery.execution ? 'runtime-applied' : 'ledger-only'
}

function buildSupervisorRuntimeControlPayload(
  runtimeDelivery: SelfIterationSupervisorRuntimeDelivery
): {
  runtimeExecution: Nullable<Record<string, unknown>>
  runtimeDeliverySkippedReason: Nullable<string>
} {
  return {
    runtimeExecution: runtimeDelivery.execution
      ? summarizeRuntimeExecution(runtimeDelivery.execution)
      : null,
    runtimeDeliverySkippedReason: toNullable(runtimeDelivery.skippedReason),
  }
}

function buildSupervisorMessageControlNextActions(
  runtimeDelivery: SelfIterationSupervisorRuntimeDelivery
): string[] {
  return runtimeDelivery.execution
    ? [
        'Use observe_task or POST /runs/events to confirm the runtime-applied supervisor message is visible in the run ledger.',
        'Continue observing the internal AI execution; it should resume from the external supervisor input.',
      ]
    : [
        'Use observe_task or POST /runs/events to confirm the message is visible in the run ledger.',
        'No internal execution was waiting for input, so this message remains an auditable supervisor event for the next repair or control turn.',
      ]
}

function buildSupervisorApprovalControlTitle(
  runtimeDelivery: SelfIterationSupervisorRuntimeDelivery,
  decision: SelfIterationSupervisorApprovalDecision
): string {
  if (runtimeDelivery.execution) {
    return decision === 'approved'
      ? 'Supervisor approval applied to runtime'
      : 'Supervisor denial applied to runtime'
  }

  return decision === 'approved' ? 'Supervisor approval granted' : 'Supervisor approval denied'
}

function buildSupervisorApprovalControlNextActions(
  runtimeDelivery: SelfIterationSupervisorRuntimeDelivery
): string[] {
  return runtimeDelivery.execution
    ? [
        'Use observe_task or POST /runs/events to confirm the runtime-applied approval is visible in the run ledger.',
        'Continue observing the internal AI execution; it should resume from the external supervisor decision.',
      ]
    : [
        'Use observe_task or POST /runs/events to confirm the approval control is visible in the run ledger.',
        'No internal execution was waiting for confirmation, so this approval remains an auditable supervisor event for the next repair or control turn.',
      ]
}

export {
  buildSupervisorApprovalControlNextActions,
  buildSupervisorApprovalControlTitle,
  buildSupervisorMessageControlNextActions,
  buildSupervisorRuntimeControlPayload,
  resolveSupervisorRuntimeControlDelivery,
}
