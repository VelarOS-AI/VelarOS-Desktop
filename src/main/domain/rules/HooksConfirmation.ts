import type { VelarHookResolveConfirmationCommand } from '@velaros/ipc'
import type { InteractionAnswer } from '@velaros/ipc/protocol'

import { normalizeHookText } from './HooksEvents'

/**
 * hook 的批准或拒绝换成卡片上的同一种回答：批准带上选项、字段或一段话；拒绝就是拒绝确认或跳过提问，
 * 理由交给模型。
 */
export function hookInteractionAnswer(
  command: Pick<VelarHookResolveConfirmationCommand, 'approved' | 'rejectionMessage' | 'answer'>
): InteractionAnswer {
  if (!command.approved) {
    const declined: InteractionAnswer = { declined: true }
    const reason = normalizeHookText(command.rejectionMessage)
    if (reason) declined.reason = reason
    return declined
  }
  const answer: InteractionAnswer = { approved: true }
  const text = normalizeHookText(command.answer?.text)
  if (text) answer.text = text
  if (command.answer?.choices) answer.choices = command.answer.choices
  if (command.answer?.values) answer.values = command.answer.values
  return answer
}
