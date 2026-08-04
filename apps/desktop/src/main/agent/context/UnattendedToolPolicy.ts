import type { ToolConfirmationDecisionOptions } from '@velaros-ai/agent/protocol'

export interface UnattendedConfirmationRejection {
  reason: string
}

/**
 * 无人值守执行不能等待 UI，也不能把“无人应答”误当成高风险授权。
 * 只有显式标记为 low 的确认可以继续走自动批准；其余确认直接拒绝。
 */
export function resolveUnattendedConfirmationRejection(
  unattended: boolean,
  options?: ToolConfirmationDecisionOptions
): Nullable<UnattendedConfirmationRejection> {
  if (!unattended) return null
  if (options?.requireManualApproval)
    return { reason: '后台定时任务不能执行需要用户现场确认的操作。' }
  if (options?.approvalRisk !== 'low') return { reason: '后台定时任务策略拒绝了高风险操作。' }
  return null
}
