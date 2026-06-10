import { SparkleIcon, WrenchIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import type { ChatMessage, ContentBlock, TextBlock, ThinkingBlock, ToolCallBlock } from '@velaros/core/types'

import styles from '@/styles/features/memory/MemoryGraphChat.module.css'

const TOOL_LABELS: Record<string, string> = {
  recall_memory: '召回记忆',
  save_memory: '保存记忆',
  search_memory: '搜索记忆',
  list_memories: '列出记忆',
  archive_memory: '归档记忆',
  delete_memory: '删除记忆',
}

function getBlockText(blocks: ContentBlock[]): string {
  return blocks
    .filter((block): block is TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
}

function toolCallLabel(name: string): string {
  return TOOL_LABELS[name] ?? name
}

function MemoryChatBlockView({ block }: { block: ContentBlock }): ReactElement {
  if (block.type === 'text') return <div className={styles.blockText}>{block.text}</div>

  if (block.type === 'thinking') {
    const thinking = block as ThinkingBlock
    return <div className={styles.blockThinking}>{thinking.text}</div>
  }

  const toolCall = block as ToolCallBlock
  const status = toolCall.isRunning ? '进行中' : toolCall.error ? '失败' : '完成'

  return (
    <div className={styles.toolChip}>
      <WrenchIcon size={12} />
      <span>{toolCallLabel(toolCall.toolName)}</span>
      <span>·</span>
      <span>{status}</span>
    </div>
  )
}

function MemoryAssistantMark({ isStreaming = false }: { isStreaming?: boolean }): ReactElement {
  return (
    <div className={`${styles.assistantMark} ${isStreaming ? styles.assistantMarkStreaming : ''}`}>
      <SparkleIcon size={14} weight={isStreaming ? 'fill' : 'regular'} />
    </div>
  )
}

export function getMessageDisplayText(message: ChatMessage): string {
  return getBlockText(message.blocks)
}

export function AssistantMessageBubble({
  message,
  isStreaming = false,
}: {
  message: ChatMessage
  isStreaming?: boolean
}): ReactElement {
  return (
    <div className={styles.assistantRow}>
      <MemoryAssistantMark isStreaming={isStreaming} />
      <div className={styles.assistantBubble}>
        {message.blocks.map((block, index) => (
          <MemoryChatBlockView key={`${message.id}-${index}`} block={block} />
        ))}
        {isStreaming ? <span className={styles.streamingDot} /> : null}
      </div>
    </div>
  )
}

export function UserMessageBubble({ text }: { text: string }): ReactElement {
  return (
    <div className={styles.userRow}>
      <div className={styles.userBubble}>{text}</div>
    </div>
  )
}
