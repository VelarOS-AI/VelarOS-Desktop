import type { ReactElement } from 'react'
import type { ContentBlock } from '@shared/types'
import { ToolCallBlock } from '@/components/debug'
import type { ChatMessageRunMarker } from '@/hooks/chat'
import {
  MessageMarkdownBlock,
  StreamingTextBlock,
  ThinkingBlock,
} from '@/components/chat/conversation/markdown/MessageMarkdownBlocks'
import { SystemToolInstallSuggestionCard } from '@/components/chat/conversation/tools/SystemToolInstallSuggestionCard'
import { CapabilityAutoApprovalNoticeCard } from '@/components/chat/conversation/tools/CapabilityAutoApprovalNoticeCard'
import { WorkspaceSwitchSuggestionCard } from '@/components/chat/conversation/tools/WorkspaceSwitchSuggestionCard'
import { WorkspaceAutoApprovalNoticeCard } from '@/components/chat/conversation/tools/WorkspaceAutoApprovalNoticeCard'
import { MemorySaveCard } from '@/components/chat/conversation/tools/MemorySaveCard'
import { shouldRenderToolBlockCompact } from '@/components/chat/conversation/models/messageBubbleToolModel'

export function MessageContentBlock({
  block,
  isStreaming,
  autoCollapseThinking = false,
  showStreamingCaret,
  sessionId,
  runMarker = null,
  planUpdateIndex,
  formatPathForDisplay,
  onOpenBrowserLink,
}: {
  block: ContentBlock
  isStreaming: boolean
  autoCollapseThinking?: boolean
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
        autoCollapse={autoCollapseThinking}
      />
    )
  }

  if (block.type === 'system-tool-install-suggestion') {
    return <SystemToolInstallSuggestionCard block={block} />
  }

  if (block.type === 'capability-auto-approval') {
    return <CapabilityAutoApprovalNoticeCard block={block} />
  }

  if (block.type === 'workspace-switch-suggestion') {
    return (
      <WorkspaceSwitchSuggestionCard
        block={block}
        sessionId={sessionId}
        formatPathForDisplay={formatPathForDisplay}
      />
    )
  }

  if (block.type === 'workspace-auto-approval') {
    return (
      <WorkspaceAutoApprovalNoticeCard block={block} formatPathForDisplay={formatPathForDisplay} />
    )
  }

  if (block.type === 'memory-save-card') {
    return <MemorySaveCard block={block} />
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
