import type { ChatMessage, TextBlock, ToolCallBlock } from '@shared/types'

function getMessageText(message: ChatMessage): string {
  return message.blocks
    .filter((block): block is TextBlock => block.type === 'text')
    .map((block) => block.text.trim())
    .filter((text) => text.length)
    .join('\n')
}

function getMessageToolBlocks(message: ChatMessage): ToolCallBlock[] {
  return message.blocks.filter((block): block is ToolCallBlock => block.type === 'tool-call')
}

export { getMessageText, getMessageToolBlocks }
