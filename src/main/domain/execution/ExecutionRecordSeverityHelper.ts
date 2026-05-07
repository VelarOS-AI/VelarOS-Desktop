import type {
  ExecutionEventSeverity,
  ExecutionRecord,
  ExecutionTaskPlanStepStatus,
  ExecutionTaskRecord,
} from '@shared/types'

class ExecutionRecordSeverityHelper {
  getExecutionStatusSeverity(status: ExecutionRecord['status']): ExecutionEventSeverity {
    switch (status) {
      case 'completed':
        return 'success'
      case 'failed':
        return 'error'
      case 'aborted':
      case 'awaiting_confirmation':
      case 'awaiting_input':
        return 'warning'
      case 'pending':
      case 'running':
        return 'info'
    }
  }

  getTaskStatusSeverity(status: ExecutionTaskRecord['status']): ExecutionEventSeverity {
    switch (status) {
      case 'completed':
        return 'success'
      case 'failed':
        return 'error'
      case 'aborted':
      case 'awaiting_confirmation':
      case 'awaiting_input':
        return 'warning'
      case 'pending':
      case 'running':
        return 'info'
    }
  }

  getPlanStepStatusSeverity(status: ExecutionTaskPlanStepStatus): ExecutionEventSeverity {
    switch (status) {
      case 'completed':
        return 'success'
      case 'failed':
        return 'error'
      case 'skipped':
        return 'warning'
      case 'pending':
      case 'delegated':
      case 'running':
        return 'info'
    }
  }
}

export { ExecutionRecordSeverityHelper }
