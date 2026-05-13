/**
 * Stable scroll keys for Dev Console conversation and target-chat panes.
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

export interface TargetChatScrollKeyInput {
  sessionId: string
  transcriptLength: number
  lastEntryId: string
  lastEntryTextLength: number
  lastEntryDetailLength: number
  sendingToken: 'sending' | 'idle'
}

export function targetChatScrollKey(input: TargetChatScrollKeyInput): string {
  return [
    input.sessionId,
    input.transcriptLength,
    input.lastEntryId,
    input.lastEntryTextLength,
    input.lastEntryDetailLength,
    input.sendingToken,
  ]
    .map(String)
    .join(':')
}
