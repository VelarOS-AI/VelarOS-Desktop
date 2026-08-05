import type { ToolConfirmationDecisionOptions } from '@velaros-ai/agent/protocol'
import { AppError } from '@velaros-ai/core/error'
import { isSystemShellCommandReadOnly } from '@velaros-ai/system'

export interface UnattendedConfirmationRejection {
  reason: string
}

/**
 * 无人值守执行不能等待 UI，也不能把“无人应答”误当成高风险授权。
 * 只有显式标记为 low 的确认可以继续走自动批准；其余确认直接拒绝。
 *
 * 注意这是一道**被动门**：它只在工具主动请求审批时才有机会开口。文案因此只承诺
 * 「本次执行不能等确认」这件它真做得到的事，不承诺「拦得住高风险操作」——后者要靠
 * {@link assertUnattendedShellCommandAllowed} 这样的正向白名单在执行入口自己把关。
 */
export function resolveUnattendedConfirmationRejection(
  unattended: boolean,
  options?: ToolConfirmationDecisionOptions
): Nullable<UnattendedConfirmationRejection> {
  if (!unattended) return null
  if (options?.requireManualApproval)
    return { reason: '后台定时任务不能执行需要用户现场确认的操作。' }
  if (options?.approvalRisk !== 'low')
    return { reason: '后台定时任务不能等待用户确认，需要确认的操作一律拒绝。' }
  return null
}

/**
 * 无人值守下的 shell 执行门：**正向白名单**，非只读命令一律拒绝。
 *
 * 反过来写（黑名单命中才请求确认）的实际保守程度 = 一条正则的覆盖面：
 * `git push --force`、`curl … | sh`、`npm publish`、`find … -delete` 一个都不在黑名单里，
 * 于是定时任务里一次审批都不触发就跑掉了。而定时任务的运行态是 never-ask + unattended，
 * 没有任何人能在事后叫停——这正是「失败方向要选对」里必须 fail-closed 的那一类。
 *
 * 判据复用 {@link isSystemShellCommandReadOnly}（白名单命令 + 重定向/子 shell/后台符整体否决），
 * 它本来就是为「判错的代价是并发放行写操作」写的，够严。被拒时把命令原样回给模型，
 * 让它在任务报告里说清楚卡在哪，而不是静默跳过。
 *
 * @param unattended 本次执行是否无人值守（宿主按调用来源判定，不采信 payload）。
 * @param command 待执行的 shell 命令原文。
 */
export function assertUnattendedShellCommandAllowed(unattended: boolean, command: string): void {
  if (!unattended || isSystemShellCommandReadOnly(command)) return
  throw new AppError(
    'PERMISSION',
    `后台定时任务只允许执行只读命令，本次被拒绝：${command}\n` +
      '请改用只读方式获取信息，或在任务结果里报告这一步需要有人值守才能完成。'
  )
}
