import type { ReactElement } from 'react'
import type { ContentBlock } from '@shared/types'
import { ToolCallBlock } from '@/components/debug'
import type { ChatMessageRunMarker } from '@/hooks/chat'
import {
  MessageMarkdownBlock,
  StreamingTextBlock,
  ThinkingBlock,
} from './MessageMarkdownBlocks'
import { SystemToolInstallSuggestionCard } from './SystemToolInstallSuggestionCard'
import { shouldRenderToolBlockCompact } from './messageBubbleToolModel'

export function MessageContentBlock({
  block,
  isStreaming,
  showStreamingCaret,
  sessionId,
  runMarker = null,
  planUpdateIndex,
  formatPathForDisplay,
  onOpenBrowserLink,
}: {
  block: ContentBlock
  isStreaming: boolean
  showStreamingCaret: boolean
  sessionId: string
  runMarker?: ChatMessageRunMarker | null
  planUpdateIndex?: number
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
}): ReactElement | null {
  if (block.type === 'tool-call') {
    return (
      <ToolCallBlock
        block={block}
        compact={shouldRenderToolBlockCompact(block.toolName)}
        sessionId={sessionId}
        planUpdateIndex={planUpdateIndex}
        formatPathForDisplay={formatPathForDisplay}
      />
    )
  }

  if (block.type === 'thinking') {
    return (
      <ThinkingBlock
        text={block.text}
        isStreaming={isStreaming}
        onOpenBrowserLink={onOpenBrowserLink}
      />
    )
  }

  if (block.type === 'system-tool-install-suggestion') {
    return <SystemToolInstallSuggestionCard block={block} />
  }

  if (block.text.isBlank) {
    return null
  }

  if (isStreaming) {
    return (
      <StreamingTextBlock
        block={block}
        showCaret={showStreamingCaret}
        formatPathForDisplay={formatPathForDisplay}
        onOpenBrowserLink={onOpenBrowserLink}
      />
    )
  }

  return (
    <MessageMarkdownBlock
      block={block}
      tailMarker={runMarker}
      formatPathForDisplay={formatPathForDisplay}
      onOpenBrowserLink={onOpenBrowserLink}
    />
  )
}
