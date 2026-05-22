import type { ReactElement } from 'react'

import type { ContentBlock } from '@shared/types'
import {
  MessageMarkdownBlock,
  StreamingTextBlock,
  ThinkingBlock,
} from '@components/chat/conversation/markdown/MessageMarkdownBlocks'
import { shouldRenderToolBlockCompact } from '@components/chat/conversation/models/messageBubbleToolModel'
import { CapabilityAutoApprovalNoticeCard } from '@components/chat/conversation/tools/CapabilityAutoApprovalNoticeCard'
import { MemorySaveCard } from '@components/chat/conversation/tools/MemorySaveCard'
import { PluginEnableSuggestionCard } from '@components/chat/conversation/tools/PluginEnableSuggestionCard'
import { SystemToolInstallSuggestionCard } from '@components/chat/conversation/tools/SystemToolInstallSuggestionCard'
import { WorkspaceSwitchSuggestionCard } from '@components/chat/conversation/tools/WorkspaceSwitchSuggestionCard'
import { ToolCallBlock } from '@components/debug'
import type { ChatMessageRunMarker } from '@hooks/chat'

type MessageContentBlockRenderContext = {
  isStreaming: boolean
  autoCollapseThinking: boolean
  showStreamingCaret: boolean
  sessionId: string
  messageId: string
  runMarker: LooseOptional<ChatMessageRunMarker>
  planUpdateIndex?: number
  blockIndex?: number
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
}

const STRUCTURED_BLOCK_RENDERERS: {
  [K in Exclude<ContentBlock['type'], 'text'>]: (
    block: ContentBlock,
    ctx: MessageContentBlockRenderContext
  ) => Nullable<ReactElement>
} = {
  'tool-call': (block, ctx) => (
    <ToolCallBlock
      block={block as Extract<ContentBlock, { type: 'tool-call' }>}
      compact={shouldRenderToolBlockCompact(
        (block as Extract<ContentBlock, { type: 'tool-call' }>).toolName
      )}
      sessionId={ctx.sessionId}
      planUpdateIndex={ctx.planUpdateIndex}
      formatPathForDisplay={ctx.formatPathForDisplay}
    />
  ),
  thinking: (block, ctx) => (
    <ThinkingBlock
      text={(block as Extract<ContentBlock, { type: 'thinking' }>).text}
      translatedLocale={(block as Extract<ContentBlock, { type: 'thinking' }>).translatedLocale}
      isStreaming={ctx.isStreaming}
      autoCollapse={ctx.autoCollapseThinking}
      messageId={ctx.messageId}
      blockIndex={ctx.blockIndex}
      onTranslateThinkingBlock={ctx.onTranslateThinkingBlock}
    />
  ),
  'system-tool-install-suggestion': (block) => (
    <SystemToolInstallSuggestionCard block={block as Extract<ContentBlock, { type: 'system-tool-install-suggestion' }>} />
  ),
  'capability-auto-approval': (block) => (
    <CapabilityAutoApprovalNoticeCard block={block as Extract<ContentBlock, { type: 'capability-auto-approval' }>} />
  ),
  'plugin-enable-suggestion': (block, ctx) => (
    <PluginEnableSuggestionCard
      block={block as Extract<ContentBlock, { type: 'plugin-enable-suggestion' }>}
      sessionId={ctx.sessionId}
    />
  ),
  'workspace-switch-suggestion': (block, ctx) => (
    <WorkspaceSwitchSuggestionCard
      block={block as Extract<ContentBlock, { type: 'workspace-switch-suggestion' }>}
      sessionId={ctx.sessionId}
      formatPathForDisplay={ctx.formatPathForDisplay}
    />
  ),
  'workspace-auto-approval': () => null,
  'memory-save-card': (block) => (
    <MemorySaveCard block={block as Extract<ContentBlock, { type: 'memory-save-card' }>} />
  ),
}

export function MessageContentBlock({
  block,
  isStreaming,
  autoCollapseThinking = false,
  showStreamingCaret,
  sessionId,
  messageId,
  runMarker = null,
  planUpdateIndex,
  blockIndex,
  formatPathForDisplay,
  onOpenBrowserLink,
  onTranslateThinkingBlock,
}: {
  block: ContentBlock
  isStreaming: boolean
  autoCollapseThinking?: boolean
  showStreamingCaret: boolean
  sessionId: string
  messageId: string
  runMarker?: LooseOptional<ChatMessageRunMarker>
  planUpdateIndex?: number
  blockIndex?: number
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
}): Nullable<ReactElement> {
  if (block.type !== 'text') {
    return STRUCTURED_BLOCK_RENDERERS[block.type](block, {
      isStreaming,
      autoCollapseThinking,
      showStreamingCaret,
      sessionId,
      messageId,
      runMarker,
      planUpdateIndex,
      blockIndex,
      formatPathForDisplay,
      onOpenBrowserLink,
      onTranslateThinkingBlock,
    })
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
