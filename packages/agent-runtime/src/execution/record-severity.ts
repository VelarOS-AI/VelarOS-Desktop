import type {
  ExecutionEventSeverity,
  ExecutionRecord,
  ExecutionTaskPlanStepStatus,
  ExecutionTaskRecord,
} from '@velaros/core/types'

/**
 * 执行状态到事件严重级别的映射。
 *
 * 让执行事件记录的严重级别与界面颜色保持一致：完成映射为成功，
 * 失败映射为错误，等待、跳过和中断映射为警告，其余映射为信息。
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
