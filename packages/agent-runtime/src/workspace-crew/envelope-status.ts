import type { ExecutionTaskStatus } from '@velaros/core/types'

import type { WorkspaceEnvelopeStatusValue } from './types'
import { WorkspaceEnvelopeStatus } from './types'

function isTerminalWorkspaceEnvelopeStatus(status: WorkspaceEnvelopeStatusValue): boolean {
  switch (status) {
    case WorkspaceEnvelopeStatus.Completed:
    case WorkspaceEnvelopeStatus.Failed:
    case WorkspaceEnvelopeStatus.Timeout:
    case WorkspaceEnvelopeStatus.Rejected:
    case WorkspaceEnvelopeStatus.Cancelled:
      return true
    case WorkspaceEnvelopeStatus.Accepted:
    case WorkspaceEnvelopeStatus.Running:
      return false
  }
}

function mapWorkspaceEnvelopeStatusToExecutionTaskStatus(
  status: WorkspaceEnvelopeStatusValue
): ExecutionTaskStatus {
  switch (status) {
    case WorkspaceEnvelopeStatus.Accepted:
      return 'pending'
    case WorkspaceEnvelopeStatus.Running:
      return 'running'
    case WorkspaceEnvelopeStatus.Completed:
      return 'completed'
    case WorkspaceEnvelopeStatus.Cancelled:
      return 'aborted'
    case WorkspaceEnvelopeStatus.Failed:
    case WorkspaceEnvelopeStatus.Timeout:
    case WorkspaceEnvelopeStatus.Rejected:
      return 'failed'
  }
}

export {
  isTerminalWorkspaceEnvelopeStatus,
  mapWorkspaceEnvelopeStatusToExecutionTaskStatus,
}
