/**
 * 会话转交（handoff）的续跑简报稿。
 *
 * 自动布防判定已移除：上下文治理压力只做诊断，不再转化为用户卡。
 * 卡片只能由 `context:handoff` 或开发调试入口显式布防，批准/拒绝仍走同一解析端口。
 * 解析回传已搬到 `handoffSuggestionResolvePort`（模块级端口，替掉旧的 window CustomEvent）。
 */
import { resolveChatMessageConversationKind } from '@velaros-ai/agent/protocol'
import { isBlank } from '@velaros-ai/core'

import type {
  ChatMessage,
  ChatSessionHandoffSuggestionState,
} from '@hooks/chat/runtime/models/chatTypes'

/**
 * 转交建议卡片 id 前缀——**只用来构造可读 id，不再当身份判据**。
 *
 * 身份走会话卡自己的 `kind: 'handoff-suggestion'`（声明式闭集）。旧实现靠 `startsWith` 嗅探前缀，
 * 那等于让"叫什么"决定"是什么"：模型只要产出一张同前缀 id 的卡就能冒充转交卡触发建新会话。
 */
export const HandoffSuggestionCardIdPrefix = 'handoff-suggestion:'

/** 续跑简报总结输入的默认最大字符数（与主进程 HandoffBriefMaxChars 对齐留余量）。 */
const HandoffTranscriptMaxChars = 150_000

type ExplicitHandoffArmDecision = 'arm' | 'reuse' | 'reject'

/** 显式交接的去重/拒绝门：拒绝不会被后续压力或重复工具调用覆盖。 */
export function decideExplicitHandoffArm(
  handoff: ChatSessionHandoffSuggestionState,
  hasCurrentCard: boolean
): ExplicitHandoffArmDecision {
  if (handoff.status === 'snoozed' || handoff.status === 'handed-off') return 'reject'
  if (handoff.status === 'armed' && handoff.armedCardId && hasCurrentCard) return 'reuse'
  return 'arm'
}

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
          : // 系统通知是 role='user' 但不是用户说的；标成 User 会让辅助模型把「回退说明」
            // 当成用户最后一次诉求，据此产出下一步推荐与转交简报。
            kind === 'system-notice'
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

/** Structured current goals supersede free-form summaries; ordinary tasks keep a sourced summary. */
export function buildHandoffContinuationPrompt(input: {
  context: string
  hasActiveGoal: boolean
  brief?: string
  latestRequest: string
  sourceSessionId: string
}): string {
  return [
    input.context,
    !input.hasActiveGoal && input.brief?.trim()
      ? `Task summary from source session ${input.sourceSessionId}:\nUse the current task state, latest user revisions, and source preferences to interpret this summary. Resolve uncertainty from the local evidence index.\n${input.brief.trim()}`
      : '',
    input.latestRequest.trim() ? `Latest user request:\n${input.latestRequest.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}
