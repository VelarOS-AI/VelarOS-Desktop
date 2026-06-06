import { memo, type ReactElement } from 'react'

import type { ContentBlock, UserActionCardResult } from '@shared/types'
import {
  MessageMarkdownBlock,
  StreamingTextBlock,
  ThinkingBlock,
} from '@components/chat/conversation/markdown/MessageMarkdownBlocks'
import { areRunMarkersEqual } from '@components/chat/conversation/models/messageBubbleRenderModel'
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

interface MessageContentBlockProps {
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
}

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
}: MessageContentBlockProps): Nullable<ReactElement> {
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

function areTextBlockPropsEqual(
  prev: Readonly<MessageContentBlockProps>,
  next: Readonly<MessageContentBlockProps>
): boolean {
  if (prev.isStreaming !== next.isStreaming) return false

  return (
    prev.formatPathForDisplay === next.formatPathForDisplay &&
    prev.onOpenBrowserLink === next.onOpenBrowserLink &&
    prev.onOpenWorkspacePath === next.onOpenWorkspacePath &&
    (!prev.isStreaming || prev.showStreamingCaret === next.showStreamingCaret) &&
    (prev.isStreaming || areRunMarkersEqual(prev.runMarker, next.runMarker))
  )
}

function areThinkingBlockPropsEqual(
  prev: Readonly<MessageContentBlockProps>,
  next: Readonly<MessageContentBlockProps>
): boolean {
  return (
    prev.isStreaming === next.isStreaming &&
    (prev.autoCollapseThinking === true) === (next.autoCollapseThinking === true) &&
    prev.messageId === next.messageId &&
    prev.blockIndex === next.blockIndex &&
    prev.onTranslateThinkingBlock === next.onTranslateThinkingBlock
  )
}

function areToolCallBlockPropsEqual(
  prev: Readonly<MessageContentBlockProps>,
  next: Readonly<MessageContentBlockProps>
): boolean {
  return (
    prev.sessionId === next.sessionId &&
    prev.planUpdateIndex === next.planUpdateIndex &&
    prev.formatPathForDisplay === next.formatPathForDisplay
  )
}

function areUserActionCardBlockPropsEqual(
  prev: Readonly<MessageContentBlockProps>,
  next: Readonly<MessageContentBlockProps>
): boolean {
  return (
    prev.sessionId === next.sessionId &&
    prev.activeUserActionCardIds === next.activeUserActionCardIds &&
    prev.onResolveUserActionCard === next.onResolveUserActionCard
  )
}

function areMessageContentBlockPropsEqual(
  prev: Readonly<MessageContentBlockProps>,
  next: Readonly<MessageContentBlockProps>
): boolean {
  if (prev.block !== next.block) return false

  switch (prev.block.type) {
    case 'text':
      return areTextBlockPropsEqual(prev, next)
    case 'thinking':
      return areThinkingBlockPropsEqual(prev, next)
    case 'tool-call':
      return areToolCallBlockPropsEqual(prev, next)
    case 'user-action-card':
      return areUserActionCardBlockPropsEqual(prev, next)
    case 'workspace-switch-suggestion':
      return (
        prev.sessionId === next.sessionId &&
        prev.formatPathForDisplay === next.formatPathForDisplay
      )
    case 'system-tool-install-suggestion':
    case 'capability-auto-approval':
    case 'workspace-auto-approval':
    case 'memory-save-card':
      return true
  }
}

export const MessageContentBlock = memo(MessageContentBlockInner, areMessageContentBlockPropsEqual)

MessageContentBlock.displayName = 'MessageContentBlock'
