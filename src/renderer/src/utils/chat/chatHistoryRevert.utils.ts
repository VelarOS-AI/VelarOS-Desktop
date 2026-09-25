import type { AppLocale } from '@velaros/ipc/protocol'
import { isConversationTurnInputMessage } from '@velaros/ipc/protocol'
import { isBlank, truncate } from '@velaros-ai/core'
import type { ConversationRewindPlan } from '@velaros-ai/ui/conversation'

import type { ChatMessage } from '@hooks/chat/runtime/models/chatTypes'
import { translateMessage } from '@/i18n'

/**
 * 撤回的判据与文案（纯函数，零 IO）。
 *
 * 撤回不删记录（revert 而不是 reset）：系统追加一条用户消息，告诉模型从哪一轮起作废，然后照常接着
 * 对话。Platform 的上下文只追加，模型本来就记得那几轮做过什么；这条消息让它把那几轮当作没有发生，并
 * 提醒它那几轮做过的改动（文件、命令等）没有还原。
 */

/** 撤回区间的清点：从被撤回的第一条用户消息到当前末尾。 */
interface RevertSurvey {
  /** 撤回区间的消息条数（含起点那条用户消息）。 */
  messageCount: number
  /** 撤回区间的用户轮次数。 */
  turnCount: number
  /** 撤回区间里产生过外部效果的调用次数（改文件、跑命令等）；撤回不还原它们。 */
  effectCount: number
}

export function surveyRevertedMessages(messages: readonly ChatMessage[]): RevertSurvey {
  let turnCount = 0
  let effectCount = 0

  for (const message of messages) {
    if (isConversationTurnInputMessage(message)) turnCount += 1
    for (const block of message.blocks)
      if (block.type === 'script-execution')
        effectCount += block.calls.filter((call) => call.effect !== 'none').length
  }

  return { messageCount: messages.length, turnCount, effectCount }
}

/**
 * 确认框的预览。确认框是 UI 包的回溯弹窗（Workbench 也用），Desktop 把文案覆盖成撤回；弹窗里
 * 「改过文件、回不去」那一档在撤回里就是「有改动不会还原」，按有外部效果的调用计数。
 */
export function buildRevertPlan(survey: RevertSurvey): ConversationRewindPlan {
  return {
    removedMessageCount: survey.messageCount,
    removedTurnCount: survey.turnCount,
    toolCallCount: survey.effectCount,
    files:
      survey.effectCount > 0
        ? { kind: 'no-snapshot', changedFileCount: survey.effectCount }
        : { kind: 'nothing-to-restore' },
  }
}

/** 撤回消息的正文：用户的口吻，模型收到的就是这段话。 */
export function buildRevertMessageText(input: {
  locale: AppLocale
  from: ChatMessage
  survey: RevertSurvey
}): string {
  const { locale, from, survey } = input
  const head = translateMessage(locale, 'chat.revertMessage', {
    excerpt: revertExcerpt(from),
    turns: survey.turnCount,
  })
  if (survey.effectCount === 0) return head

  return `${head}${translateMessage(locale, 'chat.revertMessageEffects', {
    effects: survey.effectCount,
  })}`
}

/** 被撤回那条消息的开头，没有文字时用第一个附件名。 */
function revertExcerpt(message: ChatMessage): string {
  const text = message.blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!isBlank(text)) return truncate(text, 40)

  return message.attachments?.[0]?.name ?? '…'
}
