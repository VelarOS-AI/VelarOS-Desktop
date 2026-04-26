import type { ExecutionStatus } from '@shared/types'
import { AppError } from '@shared/error'

const AllowedTransitions: Record<ExecutionStatus, ExecutionStatus[]> = {
  pending: ['awaiting_confirmation', 'running', 'aborted', 'failed'],
  awaiting_confirmation: ['running', 'aborted', 'failed'],
  running: ['awaiting_confirmation', 'awaiting_input', 'aborted', 'completed', 'failed'],
  awaiting_input: ['running', 'aborted', 'failed'],
  aborted: [],
  completed: [],
  failed: [],
}

class ExecutionStateMachine {
  canTransition(from: ExecutionStatus, to: ExecutionStatus): boolean {
    return AllowedTransitions[from].includes(to)
  }

  assertCanTransition(from: ExecutionStatus, to: ExecutionStatus): void {
    if (!this.canTransition(from, to)) {
      throw new AppError(
        'VALIDATION',
        `非法的执行状态流转：${from} -> ${to}`
      )
    }
  }
}

export { ExecutionStateMachine }
