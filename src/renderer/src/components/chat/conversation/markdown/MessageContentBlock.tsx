import {
  lazy,
  memo,
  type ReactElement,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import type { ContentBlock, TextBlock, UserActionCardResult } from '@velaros/core/types'

import { areRunMarkersEqual } from '@components/chat/conversation/models/messageBubbleRenderModel'
import { shouldRenderToolBlockCompact } from '@components/chat/conversation/models/messageBubbleToolModel'
import { AskUserCarousel } from '@components/chat/conversation/tools/AskUserCarousel'
import { CapabilityAutoApprovalNoticeCard } from '@components/chat/conversation/tools/CapabilityAutoApprovalNoticeCard'
import { ScheduledTaskProposalCard } from '@components/chat/conversation/tools/ScheduledTaskProposalCard'
import { SystemToolInstallSuggestionCard } from '@components/chat/conversation/tools/SystemToolInstallSuggestionCard'
import {
  UserActionCard,
  type UserActionResolution,
} from '@components/chat/conversation/tools/UserActionCard'
import { shouldRenderUserActionCard } from '@components/chat/conversation/tools/userActionCardVisibility'
import type { ChatMessageRunMarker } from '@hooks/chat/runtime/models/chatTypes'
import { useTimerScope } from '@hooks/generic'
import { shouldUseLiveTextRenderer } from '@utils/chat/liveTextRendererMode.utils'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

const LazyMessageMarkdownBlock = lazy(async () =>
  import('@components/chat/conversation/markdown/MessageMarkdownBlocks').then((module) => ({
    default: module.MessageMarkdownBlock,
  }))
)

const LazyStreamingTextBlock = lazy(async () =>
  import('@components/chat/conversation/markdown/MessageMarkdownBlocks').then((module) => ({
    default: module.StreamingTextBlock,
  }))
)

const LazyThinkingBlock = lazy(async () =>
  import('@components/chat/conversation/markdown/MessageMarkdownBlocks').then((module) => ({
    default: module.ThinkingBlock,
  }))
)

const LazyToolCallBlock = lazy(async () =>
  import('@components/debug/toolRenders/ToolCallBlock').then((module) => ({
    default: module.ToolCallBlock,
  }))
)

const LazyHtmlArtifactBlock = lazy(async () =>
  import('@components/chat/conversation/artifacts/HtmlArtifactBlock').then((module) => ({
    default: module.HtmlArtifactBlock,
  }))
)

type MessageContentBlockRenderContext = {
  isStreaming: boolean
  autoCollapseThinking: boolean
  sessionId: string
  messageId: string
  runMarker: LooseOptional<ChatMessageRunMarker>
  planUpdateIndex?: number
  blockIndex?: number
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
  activeUserActionCardIds?: readonly string[]
  onResolveUserActionCard?: (request: UserActionCardResult) => void | Promise<void>
  consumedScheduledTaskProposalIds?: ReadonlySet<string>
  onScheduledTaskProposalConsumed?: (proposalId: string) => void
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  streamingTextRevealSegmentKey?: string
  onStreamingTextRevealStateChange?: (request: {
    segmentKey: string
    isComplete: boolean
  }) => void
  streamingThinkingSegmentKey?: string
  onStreamingThinkingRevealStateChange?: (request: {
    segmentKey: string
    isComplete: boolean
  }) => void
}

type StructuredBlockRenderer = (
  block: ContentBlock,
  ctx: MessageContentBlockRenderContext
) => Nullable<ReactElement>

interface MessageContentBlockProps {
  block: ContentBlock
  isStreaming: boolean
  autoCollapseThinking?: boolean
  animateStreamingText: boolean
  sessionId: string
  messageId: string
  runMarker?: LooseOptional<ChatMessageRunMarker>
  planUpdateIndex?: number
  blockIndex?: number
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
  activeUserActionCardIds?: readonly string[]
  onResolveUserActionCard?: (request: UserActionCardResult) => void | Promise<void>
  consumedScheduledTaskProposalIds?: ReadonlySet<string>
  onScheduledTaskProposalConsumed?: (proposalId: string) => void
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  streamingTextRevealSegmentKey?: string
  onStreamingTextRevealStateChange?: (request: {
    segmentKey: string
    isComplete: boolean
  }) => void
  streamingThinkingSegmentKey?: string
  onStreamingThinkingRevealStateChange?: (request: {
    segmentKey: string
    isComplete: boolean
  }) => void
}

const STRUCTURED_BLOCK_RENDERERS = {
  'tool-call': (block, ctx) => (
    <Suspense fallback={null}>
      <LazyToolCallBlock
        block={block as Extract<ContentBlock, { type: 'tool-call' }>}
        compact={shouldRenderToolBlockCompact(
          (block as Extract<ContentBlock, { type: 'tool-call' }>).toolName
        )}
        sessionId={ctx.sessionId}
        planUpdateIndex={ctx.planUpdateIndex}
        formatPathForDisplay={ctx.formatPathForDisplay}
      />
    </Suspense>
  ),
  thinking: (block, ctx) => (
    <Suspense fallback={null}>
      <LazyThinkingBlock
        block={block as Extract<ContentBlock, { type: 'thinking' }>}
        isStreaming={ctx.isStreaming}
        autoCollapse={ctx.autoCollapseThinking}
        messageId={ctx.messageId}
        blockIndex={ctx.blockIndex}
        onTranslateThinkingBlock={ctx.onTranslateThinkingBlock}
        streamingRevealSegmentKey={ctx.streamingThinkingSegmentKey}
        onStreamingThinkingRevealStateChange={ctx.onStreamingThinkingRevealStateChange}
      />
    </Suspense>
  ),
  'html-artifact': (block) => (
    <Suspense fallback={null}>
      <LazyHtmlArtifactBlock block={block as Extract<ContentBlock, { type: 'html-artifact' }>} />
    </Suspense>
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
    // 提问卡（wizard）作答后不消失、只禁用：跳过"已消费即隐藏"的全局规则，保持挂载并展示用户所选。
    const isWizardCard = card.form?.presentation === 'wizard'
    if (
      !isWizardCard &&
      !shouldRenderUserActionCard(card, ctx.sessionId, ctx.activeUserActionCardIds)
    )
      return null

    const onActionComplete = optionalWhenLazy(
      isActiveBlockingCard,
      () => (resolution: UserActionResolution) =>
        ctx.onResolveUserActionCard?.({
          cardId: card.id,
          approved: resolution.approved,
          actionKind: resolution.actionKind,
          message: resolution.message,
          values: resolution.values,
          timedOut: resolution.timedOut,
        })
    )

    if (card.form?.presentation === 'wizard')
      return (
        <AskUserCarousel
          block={userActionBlock}
          sessionId={ctx.sessionId}
          disabled={card.blocking && !isActiveBlockingCard}
          onActionComplete={onActionComplete}
        />
      )

    return (
      <UserActionCard
        block={userActionBlock}
        sessionId={ctx.sessionId}
        disabled={card.blocking && !isActiveBlockingCard}
        onActionComplete={onActionComplete}
        onOpenArtifact={ctx.onOpenWorkspacePath}
      />
    )
  },
  'workspace-auto-approval': () => null,
  'scheduled-task-proposal': (block, ctx) => {
    const proposalBlock = block as Extract<ContentBlock, { type: 'scheduled-task-proposal' }>

    return (
      <ScheduledTaskProposalCard
        block={proposalBlock}
        consumed={!!ctx.consumedScheduledTaskProposalIds?.has(proposalBlock.proposal.id)}
        onConsumed={ctx.onScheduledTaskProposalConsumed}
      />
    )
  },
} satisfies Record<Exclude<ContentBlock['type'], 'text'>, StructuredBlockRenderer>

function getStructuredBlockRenderer(blockType: string): Nullable<StructuredBlockRenderer> {
  return toNullable(
    (STRUCTURED_BLOCK_RENDERERS as Partial<Record<string, StructuredBlockRenderer>>)[blockType]
  )
}

function PlainTextBlockFallback({ block }: { block: TextBlock }): ReactElement {
  const className =
    block.tone === 'error'
      ? `${styles.markdownContent} ${styles.markdownError}`
      : styles.markdownContent

  return (
    <div className={className}>
      <p className={styles.textContent}>{block.text}</p>
    </div>
  )
}

function useAfterFirstPaint(): boolean {
  const [ready, setReady] = useState(false)
  const timers = useTimerScope('MessageContentBlock.afterFirstPaint')

  useEffect(() => {
    let secondFrame: Nullable<ReturnType<typeof timers.nextFrame>> = null
    const firstFrame = timers.nextFrame(() => {
      secondFrame = timers.nextFrame(() => setReady(true), {
        label: 'chat.richMarkdown.ready',
      })
    }, { label: 'chat.richMarkdown.afterPaint' })

    return () => {
      firstFrame.cancel()
      secondFrame?.cancel()
    }
  }, [timers])

  return ready
}

function DeferredMessageMarkdownBlock({
  block,
  tailMarker,
  streamingTextRevealSegmentKey,
  formatPathForDisplay,
  onOpenBrowserLink,
  onOpenWorkspacePath,
  onStreamingTextRevealStateChange,
}: {
  block: TextBlock
  tailMarker?: LooseOptional<ChatMessageRunMarker>
  streamingTextRevealSegmentKey?: string
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
  onStreamingTextRevealStateChange?: (request: {
    segmentKey: string
    isComplete: boolean
  }) => void
}): ReactElement {
  const richRendererReady = useAfterFirstPaint()
  const fallback = <PlainTextBlockFallback block={block} />

  useLayoutEffect(() => {
    if (!streamingTextRevealSegmentKey || !onStreamingTextRevealStateChange) return

    // 静态正文不会经过 StreamingTextBlock 的逐字揭示回调。若它接手的是刚结束的
    // run，必须主动把同一完成信号闭合，否则父级会一直把附件和操作项卡在
    // “正文仍在揭示”状态，直到页面重挂载后才恢复。
    onStreamingTextRevealStateChange({
      segmentKey: streamingTextRevealSegmentKey,
      isComplete: true,
    })
  }, [onStreamingTextRevealStateChange, streamingTextRevealSegmentKey])

  if (!richRendererReady) return fallback

  return (
    <Suspense fallback={fallback}>
      <LazyMessageMarkdownBlock
        block={block}
        tailMarker={tailMarker}
        formatPathForDisplay={formatPathForDisplay}
        onOpenBrowserLink={onOpenBrowserLink}
        onOpenWorkspacePath={onOpenWorkspacePath}
      />
    </Suspense>
  )
}

function MessageContentBlockInner({
  block,
  isStreaming,
  autoCollapseThinking = false,
  animateStreamingText,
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
  consumedScheduledTaskProposalIds,
  onScheduledTaskProposalConsumed,
  onTranslateThinkingBlock,
  streamingTextRevealSegmentKey,
  onStreamingTextRevealStateChange,
  streamingThinkingSegmentKey,
  onStreamingThinkingRevealStateChange,
}: MessageContentBlockProps): Nullable<ReactElement> {
  const hasRenderedLiveTextRef = useRef(false)

  if (block.type !== 'text') {
    const renderer = getStructuredBlockRenderer(block.type)
    if (!renderer) return null

    return renderer(block, {
      isStreaming,
      autoCollapseThinking,
      sessionId,
      messageId,
      runMarker,
      planUpdateIndex,
      blockIndex,
      formatPathForDisplay,
      onOpenBrowserLink,
      onOpenWorkspacePath,
      activeUserActionCardIds,
      onResolveUserActionCard,
      consumedScheduledTaskProposalIds,
      onScheduledTaskProposalConsumed,
      onTranslateThinkingBlock,
      streamingThinkingSegmentKey,
      onStreamingThinkingRevealStateChange,
    })
  }

  if (block.text.isBlank) return null

  const useLiveTextRenderer = shouldUseLiveTextRenderer({
    isStreaming,
    animateStreamingText,
    hasRenderedLiveText: hasRenderedLiveTextRef.current,
  })

  if (useLiveTextRenderer) {
    hasRenderedLiveTextRef.current = true
    const streamingTextRevealKey = `${sessionId}:${messageId}:${
      blockIndex ?? streamingTextRevealSegmentKey ?? 'text'
    }:${block.tone ?? 'default'}`

    return (
      <Suspense fallback={<PlainTextBlockFallback block={block} />}>
        <LazyStreamingTextBlock
          block={block}
          animateText={isStreaming && animateStreamingText}
          isMessageStreaming={isStreaming}
          revealKey={streamingTextRevealKey}
          streamingRevealSegmentKey={streamingTextRevealSegmentKey}
          tailMarker={!isStreaming && runMarker ? runMarker : null}
          formatPathForDisplay={formatPathForDisplay}
          onOpenBrowserLink={onOpenBrowserLink}
          onOpenWorkspacePath={onOpenWorkspacePath}
          onStreamingTextRevealStateChange={onStreamingTextRevealStateChange}
        />
      </Suspense>
    )
  }

  return (
    <DeferredMessageMarkdownBlock
      block={block}
      tailMarker={runMarker}
      streamingTextRevealSegmentKey={streamingTextRevealSegmentKey}
      formatPathForDisplay={formatPathForDisplay}
      onOpenBrowserLink={onOpenBrowserLink}
      onOpenWorkspacePath={onOpenWorkspacePath}
      onStreamingTextRevealStateChange={onStreamingTextRevealStateChange}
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
    prev.streamingTextRevealSegmentKey === next.streamingTextRevealSegmentKey &&
    prev.onStreamingTextRevealStateChange === next.onStreamingTextRevealStateChange &&
    (!prev.isStreaming || prev.animateStreamingText === next.animateStreamingText) &&
    (prev.isStreaming || areRunMarkersEqual(prev.runMarker, next.runMarker))
  )
}

function areThinkingBlockPropsEqual(
  prev: Readonly<MessageContentBlockProps>,
  next: Readonly<MessageContentBlockProps>
): boolean {
  return (
    prev.isStreaming === next.isStreaming &&
    !!prev.autoCollapseThinking === !!next.autoCollapseThinking &&
    prev.messageId === next.messageId &&
    prev.blockIndex === next.blockIndex &&
    prev.onTranslateThinkingBlock === next.onTranslateThinkingBlock &&
    prev.streamingThinkingSegmentKey === next.streamingThinkingSegmentKey &&
    prev.onStreamingThinkingRevealStateChange === next.onStreamingThinkingRevealStateChange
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

function isScheduledTaskProposalConsumed(props: Readonly<MessageContentBlockProps>): boolean {
  const block = props.block as Extract<ContentBlock, { type: 'scheduled-task-proposal' }>

  return !!props.consumedScheduledTaskProposalIds?.has(block.proposal.id)
}

function areScheduledTaskProposalBlockPropsEqual(
  prev: Readonly<MessageContentBlockProps>,
  next: Readonly<MessageContentBlockProps>
): boolean {
  return (
    isScheduledTaskProposalConsumed(prev) === isScheduledTaskProposalConsumed(next) &&
    prev.onScheduledTaskProposalConsumed === next.onScheduledTaskProposalConsumed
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
    case 'html-artifact':
      return true
    case 'user-action-card':
      return areUserActionCardBlockPropsEqual(prev, next)
    case 'system-tool-install-suggestion':
    case 'capability-auto-approval':
    case 'workspace-auto-approval':
      return true
    case 'scheduled-task-proposal':
      return areScheduledTaskProposalBlockPropsEqual(prev, next)
  }
}

export const MessageContentBlock = memo(MessageContentBlockInner, areMessageContentBlockPropsEqual)

MessageContentBlock.displayName = 'MessageContentBlock'
