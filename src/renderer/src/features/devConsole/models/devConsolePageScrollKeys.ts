/**
 * Dev Console 会话面板使用的稳定滚动 key。
 */

export interface ConversationScrollKeyInput {
  sessionId: string
  messageCount: number
  lastMessageId: string
  lastMessageBlockCount: number
  lastBlockType: string
  lastBlockTextLength: string | number
  queuedMessageCount: number
  lastQueuedMessageId: string
  runtimeStatus: string
  awaitingInputQuestion: string
  awaitingConfirmationMessage: string
}

export function conversationScrollKey(input: ConversationScrollKeyInput): string {
  return [
    input.sessionId,
    input.messageCount,
    input.lastMessageId,
    input.lastMessageBlockCount,
    input.lastBlockType,
    input.lastBlockTextLength,
    input.queuedMessageCount,
    input.lastQueuedMessageId,
    input.runtimeStatus,
    input.awaitingInputQuestion,
    input.awaitingConfirmationMessage,
  ]
    .map(String)
    .join(':')
}
