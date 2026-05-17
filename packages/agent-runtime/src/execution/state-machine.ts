import { AppError } from '@velaros/core/error'
import type { ExecutionStatus } from '@velaros/core/types'

/**
 * 合法状态迁移表。
 *
 * - pending:               起始态，可进入等待确认/运行/中断/失败。
 * - awaiting_confirmation: 等待用户确认（同意 -> running，拒绝 -> failed，取消 -> aborted）。
 * - running:               进行中，可暂停等待输入/确认，也可正常完成或异常结束。
 * - awaiting_input:        等待用户文本输入，提交后回到 running。
 * - aborted/completed/failed: 终态，不再允许任何迁移。
 */
const AllowedTransitions: Record<ExecutionStatus, ExecutionStatus[]> = {
  pending: ['awaiting_confirmation', 'running', 'aborted', 'failed'],
  awaiting_confirmation: ['running', 'aborted', 'failed'],
  running: ['awaiting_confirmation', 'awaiting_input', 'aborted', 'completed', 'failed'],
  awaiting_input: ['running', 'aborted', 'failed'],
  aborted: [],
  completed: [],
  failed: [],
}

/**
 * 执行状态机。
 *
 * 提供合法状态迁移校验，防止 ExecutionRecord 从终态被错误地拉回到中间态，
 * 或跳过必要中间态（如直接从 pending 跳到 completed）。
 */
class ExecStateMachine {
  public canTransition(from: ExecutionStatus, to: ExecutionStatus): boolean {
    return AllowedTransitions[from].includes(to)
  }

  public assertCanTransition(from: ExecutionStatus, to: ExecutionStatus): void {
    if (!this.canTransition(from, to)) {
      throw new AppError(
        'VALIDATION',
        `非法的执行状态流转：${from} -> ${to}`
      )
    }
  }
}

export { ExecStateMachine }
export { ExecStateMachine as ExecutionStateMachine }
