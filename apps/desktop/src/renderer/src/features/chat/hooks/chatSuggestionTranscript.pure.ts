import { resolveChatMessageConversationKind } from '@velaros-ai/agent/protocol'

import type { ChatMessage } from '@hooks/chat/runtime/models/chatTypes'

const DefaultSuggestionTranscriptMaxChars = 48_000

function readVisibleMessageText(message: ChatMessage): string {
  return message.blocks
    .map((block) => (block.type === 'text' ? block.text.trim() : ''))
    .filter((text) => !!text)
    .join('\n')
}

/** 下一步推荐只需要最近可见对话；thinking、工具 payload 和旧首部都不进入辅助请求。 */
export function buildChatSuggestionTranscript(
  messages: readonly ChatMessage[],
  maxChars = DefaultSuggestionTranscriptMaxChars
): string {
  const transcript = messages
    .flatMap((message) => {
      if (message.role !== 'user' && message.role !== 'assistant') return []
      const text = readVisibleMessageText(message)
      if (!text) return []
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
      return [`${speaker}: ${text}`]
    })
    .join('\n\n')

  return transcript.length <= maxChars ? transcript : transcript.slice(-maxChars)
}
