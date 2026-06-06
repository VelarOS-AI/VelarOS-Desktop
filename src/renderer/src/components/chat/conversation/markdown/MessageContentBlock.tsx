import { memo, type ReactElement } from 'react'

import type { ContentBlock, UserActionCardResult } from '@shared/types'
import {
  MessageMarkdownBlock,
  StreamingTextBlock,
  ThinkingBlock,
} from '@components/chat/conversation/markdown/MessageMarkdownBlocks'
import { shouldRenderToolBlockCompact } from '@components/chat/conversation/models/messageBubbleToolModel'
import { CapabilityAutoApprovalNoticeCard } from '@components/chat/conversation/tools/CapabilityAutoApprovalNoticeCard'
import { MemorySaveCard } from '@components/chat/conversation/tools/MemorySaveCard'
import { SystemToolInstallSuggestionCard } from '@components/chat/conversation/tools/SystemToolInstallSuggestionCard'
import { UserActionCard } from '@components/chat/conversation/tools/UserActionCard'
import { shouldRenderUserActionCard } from '@components/chat/conversation/tools/userActionCardVisibility'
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
  onOpenWorkspacePath?: (path: string) => void | Promise<void>
  activeUserActionCardIds?: readonly string[]
  onResolveUserActionCard?: (request: UserActionCardResult) => void | Promise<void>
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
}

type StructuredBlockRenderer = (
  block: ContentBlock,
  ctx: MessageContentBlockRenderContext
) => Nullable<ReactElement>

const STRUCTURED_BLOCK_RENDERERS = {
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
      block={block as Extract<ContentBlock, { type: 'thinking' }>}
      isStreaming={ctx.isStreaming}
      autoCollapse={ctx.autoCollapseThinking}
      messageId={ctx.messageId}
      blockIndex={ctx.blockIndex}
      onTranslateThinkingBlock={ctx.onTranslateThinkingBlock}
    />
  ),
  'system-tool-install-suggestion': (block) => (
    <SystemToolInstallSuggestionCard
      block={block as Extract<ContentBlock, { type: 'system-tool-install-suggestion' }>}
    />
  ),
  'capability-auto-approval': (block) => (
    <CapabilityAutoApprovalNoticeCard
      block={block as Extract<ContentBlock, { type: 'capability-auto-approval' }>}
    />
  ),
  'user-action-card': (block, ctx) => {
    const userActionBlock = block as Extract<ContentBlock, { type: 'user-action-card' }>
    const card = userActionBlock.card
    const isActiveBlockingCard = card.blocking && !!ctx.activeUserActionCardIds?.includes(card.id)
    if (!shouldRenderUserActionCard(card, ctx.sessionId, ctx.activeUserActionCardIds)) return null

    return (
      <UserActionCard
        block={userActionBlock}
        sessionId={ctx.sessionId}
        disabled={card.blocking && !isActiveBlockingCard}
        onActionComplete={
          optionalWhenLazy(isActiveBlockingCard, () => (resolution) =>
                ctx.onResolveUserActionCard?.({
                  cardId: card.id,
                  approved: resolution.approved,
                  actionKind: resolution.actionKind,
                  message: resolution.message,
                  values: resolution.values,
                  timedOut: resolution.timedOut,
                }))
        }
      />
    )
  },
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
} satisfies Record<Exclude<ContentBlock['type'], 'text'>, StructuredBlockRenderer>

function getStructuredBlockRenderer(blockType: string): Nullable<StructuredBlockRenderer> {
  return toNullable(
    (STRUCTURED_BLOCK_RENDERERS as Partial<Record<string, StructuredBlockRenderer>>)[blockType]
  )
}

function MessageContentBlockInner({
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
  onOpenWorkspacePath,
  activeUserActionCardIds,
  onResolveUserActionCard,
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
  onOpenWorkspacePath?: (path: string) => void | Promise<void>
  activeUserActionCardIds?: readonly string[]
  onResolveUserActionCard?: (request: UserActionCardResult) => void | Promise<void>
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
}): Nullable<ReactElement> {
  if (block.type !== 'text') {
    const renderer = getStructuredBlockRenderer(block.type)
    if (!renderer) return null

    return renderer(block, {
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
      activeUserActionCardIds,
      onResolveUserActionCard,
      onTranslateThinkingBlock,
    })
  }

  if (block.text.isBlank) return null

  if (isStreaming) return (
      <StreamingTextBlock
        block={block}
        showCaret={showStreamingCaret}
        formatPathForDisplay={formatPathForDisplay}
        onOpenBrowserLink={onOpenBrowserLink}
        onOpenWorkspacePath={onOpenWorkspacePath}
      />
    )

  return (
    <MessageMarkdownBlock
      block={block}
      tailMarker={runMarker}
      formatPathForDisplay={formatPathForDisplay}
      onOpenBrowserLink={onOpenBrowserLink}
      onOpenWorkspacePath={onOpenWorkspacePath}
    />
  )
}

export const MessageContentBlock = memo(MessageContentBlockInner)

MessageContentBlock.displayName = 'MessageContentBlock'
