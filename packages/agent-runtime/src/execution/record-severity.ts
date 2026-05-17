import type {
  ExecutionEventSeverity,
  ExecutionRecord,
  ExecutionTaskPlanStepStatus,
  ExecutionTaskRecord,
} from '@velaros/core/types'

/**
 * 执行状态到事件 severity 的映射。
 *
 * 让 ExecutionEventRecord 的 severity 与 UI 颜色保持一致：completed -> success、
 * failed -> error、awaiting_xxx / skipped / aborted -> warning，其余为 info。
 */
class ExecRecordSeverity {
  public getExecutionStatusSeverity(status: ExecutionRecord['status']): ExecutionEventSeverity {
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

  public getTaskStatusSeverity(status: ExecutionTaskRecord['status']): ExecutionEventSeverity {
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

  public getPlanStepStatusSeverity(status: ExecutionTaskPlanStepStatus): ExecutionEventSeverity {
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

export { ExecRecordSeverity }
export { ExecRecordSeverity as ExecutionRecordSeverityHelper }
