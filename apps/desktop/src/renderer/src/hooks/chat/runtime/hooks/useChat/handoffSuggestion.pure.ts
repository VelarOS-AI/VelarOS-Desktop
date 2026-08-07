/**
 * 会话转交（handoff）布防判定 + 续跑简报稿。
 *
 * ## 判定信号的权威已经搬家（上下文治理 v2）
 * v1 在渲染层自己采样"压缩 runway 是否在收缩"来猜降级——那是把治理决策放在 React effect 里，
 * 且瞬时用量会被各条泄压路径持续拉低，"压不下去"几乎永远不成立。v2 的判据由 main 进程的治理器
 * 给出（连续 N 次 epoch 节省率不足且 post-epoch 占用仍高），随流事件的 `governance.handoffArmed`
 * 逐轮到达。本模块因此**只剩布防节奏**（去重 / snooze 冷却），不再自己算信号。
 *
 * 卡片 id / 布防节奏 / 简报稿三件仍在这里：它们属于卡 UI 与续跑链路，与判据换源无关。
 * 解析回传已搬到 `handoffSuggestionResolvePort`（模块级端口，替掉旧的 window CustomEvent）。
 */
import {
  resolveChatMessageConversationKind,
  type StreamContextGovernanceState,
} from '@velaros-ai/agent/protocol'
import { isBlank, isNumber } from '@velaros-ai/core'

import type {
  ChatMessage,
  ChatSessionHandoffSuggestionState,
} from '@hooks/chat/runtime/models/chatTypes'

/**
 * 转交建议卡片 id 前缀——**只用来构造可读 id，不再当身份判据**。
 *
 * 身份走坞项自己的 `kind: 'handoff-suggestion'`（声明式闭集）。旧实现靠 `startsWith` 嗅探前缀，
 * 那等于让"叫什么"决定"是什么"：模型只要产出一张同前缀 id 的卡就能冒充转交卡触发建新会话。
 */
export const HandoffSuggestionCardIdPrefix = 'handoff-suggestion:'

/** 拒绝后再过这么多个治理 epoch 且治理器仍说该转交，才重新布防卡片。 */
export const HandoffReArmEpochDelta = 1

/** 续跑简报总结输入的默认最大字符数（与主进程 HandoffBriefMaxChars 对齐留余量）。 */
export const HandoffTranscriptMaxChars = 150_000

function extractMessagePlainText(message: ChatMessage): string {
  return message.blocks
    .map((block) => {
      if (block.type === 'text') return block.text.trim()
      if (block.type === 'thinking') return ''
      return ''
    })
    .filter((text) => !isBlank(text))
    .join('\n')
}

/**
 * 把会话消息拍平成给辅助模型总结续跑简报的纯文本对话稿。
 * 只取 user/assistant 的可见文本，丢弃 thinking / 工具卡等结构块；尾部优先保留（截断头部）。
 */
export function buildHandoffTranscript(
  messages: readonly ChatMessage[],
  maxChars = HandoffTranscriptMaxChars
): string {
  const lines: string[] = []
  for (const message of messages) {
    if (message.role !== 'user' && message.role !== 'assistant') continue
    const text = extractMessagePlainText(message)
    if (isBlank(text)) continue
    const kind = resolveChatMessageConversationKind(message)
    const speaker =
      kind === 'run-guidance'
        ? 'Guidance'
        : kind === 'interaction-reply'
          ? 'User reply'
          // 系统通知是 role='user' 但不是用户说的；标成 User 会让辅助模型把「回退说明」
          // 当成用户最后一次诉求，据此产出下一步推荐与转交简报。
          : kind === 'system-notice'
            ? 'System note'
            : message.role === 'user'
              ? 'User'
              : 'Assistant'
    lines.push(`${speaker}: ${text}`)
  }

  const transcript = lines.join('\n\n')
  if (transcript.length <= maxChars) return transcript

  // 续跑最关心近况：超长时保留尾部。
  return transcript.slice(transcript.length - maxChars)
}

/**
 * 此刻是否应「布防」转交卡。
 *
 * 判据本身不在这里算——`governance.handoffArmed` 是 main 进程治理器的判决，渲染层只决定节奏：
 * - 治理状态缺席 → 不布防。缺席是"这轮没信号"（会话还没跑过 / 编译器当时没持有治理会话），
 *   不是"治理器说别布防"；上游因此宁可让它 undefined 也不伪造 `handoffArmed:false`，
 *   两者在这里同样不布防，但缺席永远不会被当成一条权威的否定信号缓存下来。
 * - armed / handed-off → 不重复布防；
 * - snoozed → 需再过 {@link HandoffReArmEpochDelta} 个 epoch 且治理器仍坚持，才重弹。
 */
export function shouldArmHandoffSuggestion(
  handoff: ChatSessionHandoffSuggestionState,
  governance: LooseOptional<StreamContextGovernanceState>
): boolean {
  if (!governance?.handoffArmed) return false
  if (handoff.status === 'armed' || handoff.status === 'handed-off') return false

  if (handoff.status === 'snoozed') {
    if (!isNumber(handoff.snoozedAtEpoch)) return true
    return governance.epoch - handoff.snoozedAtEpoch >= HandoffReArmEpochDelta
  }

  return true
}
