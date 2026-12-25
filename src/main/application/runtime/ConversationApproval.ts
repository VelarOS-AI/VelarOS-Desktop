import { isBoolean, isNonBlankString, isPlainObject, isTrue } from '@velaros-ai/velaros/core'
import type { ApprovalDecision } from '@velaros-ai/velaros/kernel'
import type { ConversationWorkspaceOptions } from '../../domain/types/ConversationTypes'

/** 任务执行和收尾共用权限策略。网站登录仍由用户接手。 */
export async function decideApproval(
  mode: ConversationWorkspaceOptions['confirmationMode'],
  signal: AbortSignal,
  ask: () => Promise<unknown>,
  requireUser = false
): Promise<ApprovalDecision> {
  signal.throwIfAborted()
  if (mode === 'never-ask' && !requireUser) return { approved: true, message: null }
  const answer = await ask()
  signal.throwIfAborted()
  const approved = isBoolean(answer) ? answer : isPlainObject(answer) && isTrue(answer.approved)
  const reason = isPlainObject(answer) && isNonBlankString(answer.reason) ? answer.reason : null
  return { approved, message: approved ? null : reason }
}
