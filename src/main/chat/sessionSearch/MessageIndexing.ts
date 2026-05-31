import type { ChatMessage } from '@shared/types'

import { getMessageText, getMessageToolBlocks } from '../contextRetrieval/Messages'
import { stringifyPayload, truncate } from '../contextRetrieval/Text'

interface IndexedSessionMessage {
  messageId: string
  messageIndex: number
  role: ChatMessage['role']
  timestamp: number
  text: string
  searchableText: string
}

function buildIndexedSessionMessages(messages: ChatMessage[]): IndexedSessionMessage[] {
  return messages.map((message, index) => {
    const text = getMessageText(message)
    const toolBlocks = getMessageToolBlocks(message)
    const toolNames = [...new Set(toolBlocks.map((block) => block.toolName))]
    const searchableText = [
      text,
      message.role,
      message.id,
      ...toolNames,
      ...toolBlocks.map((block) => stringifyPayload(block.args, 1_000)),
    ].join('\n')

    return {
      messageId: message.id,
      messageIndex: index,
      role: message.role,
      timestamp: message.timestamp,
      text,
      searchableText,
    }
  })
}

function buildMessageEmbedText(message: IndexedSessionMessage, maxChars: number): string {
  const source = message.text.trim() || message.searchableText
  return truncate(source, maxChars)
}

export { buildIndexedSessionMessages, buildMessageEmbedText, type IndexedSessionMessage }
