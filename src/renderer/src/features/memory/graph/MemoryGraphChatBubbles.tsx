import { SparkleIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import type { ChatMessage, ContentBlock, TextBlock } from '@velaros/core/types'

import { MessageContentBlock } from '@components/chat/conversation/markdown/MessageContentBlock'

import styles from '@/styles/features/memory/MemoryGraphChat.module.css'

function getBlockText(blocks: ContentBlock[]): string {
  return blocks
    .filter((block): block is TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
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
  sessionId,
  isStreaming = false,
}: {
  message: ChatMessage
  sessionId: string
  isStreaming?: boolean
}): ReactElement {
  // 复用主聊天管线渲染每个 block（文本 / 思考 / 工具卡），不再自维护一套简化气泡——
  // 工具卡、markdown、思考折叠等行为与主界面完全一致（见 MessageContentBlock）。
  return (
    <div className={styles.assistantRow}>
      <MemoryAssistantMark isStreaming={isStreaming} />
      <div className={styles.assistantBubble}>
        {message.blocks.map((block, index) => (
          <MessageContentBlock
            key={`${message.id}-${index}`}
            block={block}
            isStreaming={isStreaming}
            animateStreamingText={false}
            sessionId={sessionId}
            messageId={message.id}
            blockIndex={index}
          />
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
