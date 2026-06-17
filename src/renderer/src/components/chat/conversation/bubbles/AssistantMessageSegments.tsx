import React, { memo, type ReactElement, type ReactNode, useMemo } from 'react'

import type {
  ChatMessage,
  ContentBlock,
  ToolCallBlock as ToolCallBlockType,
  UserActionCardResult,
} from '@velaros/core/types'

import { MessageContentBlock } from '@components/chat/conversation/markdown/MessageContentBlock'
import {
  getAssistantResponseDurationMs,
  getProcessedActivityDisclosureLabel,
  getProcessedActivitySummaryBoundaryIndex,
  type GoalCompletionActivitySummary,
  type MessageRenderSegment,
  messageSegmentHasSupersededPlanUpdate,
  shouldUseProcessedActivitySummaryBoundary,
} from '@components/chat/conversation/models/messageBubbleRenderModel'
import {
  MergedToolCallRow,
  ToolActivityDisclosure,
  ToolCallGroup,
} from '@components/chat/conversation/tools/MessageToolActivity'
import type { ChatMessageRunMarker } from '@hooks/chat/runtime/models/chatTypes'
import {
  isToolActivitySummaryExcludedToolCall,
  type ToolRenderSegment,
} from '@utils/tool/toolCallRenderGrouping.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

interface MessageSegmentSuffixState {
  hasStartedTextAfter: boolean
  hasStartedThinkingAfter: boolean
  hasStartedToolActivityAfter: boolean
}

type ActivitySegmentRenderer = () => Nullable<ReactElement>

const EmptyMessageSegmentSuffixState: MessageSegmentSuffixState = {
  hasStartedTextAfter: false,
  hasStartedThinkingAfter: false,
  hasStartedToolActivityAfter: false,
}

function messageSegmentStartsText(segment: MessageRenderSegment): boolean {
  return (
    segment.kind === 'segment' &&
    segment.segment.kind === 'block' &&
    segment.segment.block.type === 'text' &&
    !segment.segment.block.text.isBlank
  )
}

function messageSegmentStartsThinking(segment: MessageRenderSegment): boolean {
  return (
    segment.kind === 'segment' &&
    segment.segment.kind === 'block' &&
    segment.segment.block.type === 'thinking' &&
    !segment.segment.block.text.isBlank
  )
}

function messageSegmentStartsToolActivity(segment: MessageRenderSegment): boolean {
  return segment.kind === 'activity-group' && !segment.blocks.isEmpty
}

function buildMessageSegmentSuffixStates(
  segments: readonly MessageRenderSegment[]
): MessageSegmentSuffixState[] {
  const suffixStates: MessageSegmentSuffixState[] = []
  let hasStartedTextAfter = false
  let hasStartedThinkingAfter = false
  let hasStartedToolActivityAfter = false

  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index]
    suffixStates[index] = {
      hasStartedTextAfter,
      hasStartedThinkingAfter,
      hasStartedToolActivityAfter,
    }

    if (!segment) continue

    hasStartedTextAfter ||= messageSegmentStartsText(segment)
    hasStartedThinkingAfter ||= messageSegmentStartsThinking(segment)
    hasStartedToolActivityAfter ||= messageSegmentStartsToolActivity(segment)
  }

  return suffixStates
}

function shouldAutoCollapseThinkingSegmentFromSuffixState(
  segment: MessageRenderSegment,
  suffixState: MessageSegmentSuffixState,
  isStreaming: boolean
): boolean {
  if (!messageSegmentStartsThinking(segment)) return false

  return (
    !isStreaming ||
    suffixState.hasStartedTextAfter ||
    suffixState.hasStartedToolActivityAfter
  )
}

function shouldCollapseActivityGroupSegmentFromSuffixState(
  segment: MessageRenderSegment,
  suffixState: MessageSegmentSuffixState,
  isStreaming: boolean,
  latestPlanUpdateToolCallId?: LooseOptional<string>
): boolean {
  if (segment.kind !== 'activity-group') return false

  return (
    segment.blocks.length > 1 ||
    !isStreaming ||
    suffixState.hasStartedTextAfter ||
    suffixState.hasStartedThinkingAfter ||
    messageSegmentHasSupersededPlanUpdate(segment, latestPlanUpdateToolCallId)
  )
}

function shouldRenderOutsideProcessedActivityDisclosure(segment: MessageRenderSegment): boolean {
  return (
    segment.kind === 'segment' &&
    segment.segment.kind === 'block' &&
    segment.segment.block.type === 'tool-call' &&
    isToolActivitySummaryExcludedToolCall(segment.segment.block)
  )
}

function collectToolCallBlocksFromToolRenderSegment(
  segment: ToolRenderSegment,
  blocks: ToolCallBlockType[]
): void {
  switch (segment.kind) {
    case 'tool-group':
      blocks.push(...segment.blocks)
      return
    case 'merged-tool':
      blocks.push(...segment.group.blocks)
      return
    case 'block':
      if (segment.block.type === 'tool-call') {
        blocks.push(segment.block)
      }
      return
  }
}

function collectToolCallBlocksFromMessageRenderSegment(
  segment: MessageRenderSegment,
  blocks: ToolCallBlockType[]
): void {
  if (segment.kind === 'activity-group') {
    blocks.push(...segment.blocks)
    return
  }

  collectToolCallBlocksFromToolRenderSegment(segment.segment, blocks)
}

function AssistantMessageSegmentsInner({
  messageRenderSegments,
  isStreaming,
  messageId,
  lastTextSegmentKey,
  streamingTextSegmentKey,
  sessionId,
  runMarker = null,
  planUpdateIndexByToolCallId,
  latestPlanUpdateToolCallId,
  getBlockIndex,
  formatPathForDisplay,
  onOpenBrowserLink,
  onOpenWorkspacePath,
  activeUserActionCardIds,
  onResolveUserActionCard,
  onTranslateThinkingBlock,
  activityTrailingElement = null,
  goalCompletionSummary = null,
  questionMessage = null,
  renderAfterToolCall,
}: {
  messageRenderSegments: MessageRenderSegment[]
  isStreaming: boolean
  messageId: string
  lastTextSegmentKey?: string
  streamingTextSegmentKey?: LooseOptional<string>
  sessionId: string
  runMarker?: LooseOptional<ChatMessageRunMarker>
  questionMessage?: LooseOptional<ChatMessage>
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
  latestPlanUpdateToolCallId?: LooseOptional<string>
  getBlockIndex?: (block: ContentBlock) => number | undefined
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
  activeUserActionCardIds?: readonly string[]
  onResolveUserActionCard?: (request: UserActionCardResult) => void | Promise<void>
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  activityTrailingElement?: LooseOptional<ReactElement>
  goalCompletionSummary?: LooseOptional<GoalCompletionActivitySummary>
  renderAfterToolCall?: (block: ToolCallBlockType) => Nullable<ReactNode>
}): ReactElement {
  const { locale } = useI18n()
  const responseDurationMs = useMemo(
    () =>
      getAssistantResponseDurationMs({
        questionMessage,
        runMarker,
        isStreaming,
      }),
    [isStreaming, questionMessage, runMarker]
  )
  const processedActivitySummaryBoundaryIndex = useMemo(
    () => getProcessedActivitySummaryBoundaryIndex(messageRenderSegments),
    [messageRenderSegments]
  )
  const shouldUseProcessedActivityBoundary = useMemo(
    () =>
      shouldUseProcessedActivitySummaryBoundary({
        isStreaming,
        runMarker,
      }),
    [isStreaming, runMarker]
  )
  const hasFinalSummaryText =
    shouldUseProcessedActivityBoundary && processedActivitySummaryBoundaryIndex > 0
  const segmentSuffixStates = useMemo(
    () => buildMessageSegmentSuffixStates(messageRenderSegments),
    [messageRenderSegments]
  )

  const renderAfterToolCallElements = (
    segment: MessageRenderSegment,
    keyPrefix: string
  ): ReactNode[] => {
    if (!renderAfterToolCall) return []

    const toolCallBlocks: ToolCallBlockType[] = []
    collectToolCallBlocksFromMessageRenderSegment(segment, toolCallBlocks)

    return toolCallBlocks.flatMap((block) => {
      const element = renderAfterToolCall(block)

      return isPresent(element)
        ? [<React.Fragment key={`${keyPrefix}:after-tool:${block.toolCallId}`}>{element}</React.Fragment>]
        : []
    })
  }

  const renderToolRenderSegment = (
    segment: ToolRenderSegment,
    options: { autoCollapseThinking?: boolean } = {}
  ): Nullable<ReactElement> => {
    switch (segment.kind) {
      case 'tool-group':
        return (
          <ToolCallGroup
            key={segment.key}
            blocks={segment.blocks}
            sessionId={sessionId}
            planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
            formatPathForDisplay={formatPathForDisplay}
          />
        )
      case 'merged-tool':
        return (
          <MergedToolCallRow
            key={segment.key}
            group={segment.group}
            sessionId={sessionId}
            planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
            formatPathForDisplay={formatPathForDisplay}
          />
        )
      case 'block':
        break
    }

    const planUpdateIndex =
      optionalWhenLazy(segment.block.type === 'tool-call', () =>
        planUpdateIndexByToolCallId?.get((segment.block as Extract<ContentBlock, { type: 'tool-call' }>).toolCallId)
      )

    return (
      <React.Fragment key={segment.key}>
        <MessageContentBlock
          block={segment.block}
          isStreaming={isStreaming}
          autoCollapseThinking={options.autoCollapseThinking}
          animateStreamingText={segment.key === streamingTextSegmentKey}
          sessionId={sessionId}
          messageId={messageId}
          runMarker={
            !isStreaming && runMarker && segment.key === lastTextSegmentKey ? runMarker : null
          }
          planUpdateIndex={planUpdateIndex}
          blockIndex={getBlockIndex?.(segment.block)}
          formatPathForDisplay={formatPathForDisplay}
          onOpenBrowserLink={onOpenBrowserLink}
          onOpenWorkspacePath={onOpenWorkspacePath}
          activeUserActionCardIds={activeUserActionCardIds}
          onResolveUserActionCard={onResolveUserActionCard}
          onTranslateThinkingBlock={onTranslateThinkingBlock}
        />
      </React.Fragment>
    )
  }

  const shouldRenderInlineActivitySegment = (
    segment: MessageRenderSegment,
    index: number
  ): boolean => {
    const suffixState = segmentSuffixStates[index] ?? EmptyMessageSegmentSuffixState

    if (segment.kind === 'activity-group')
      return (
        !isStreaming ||
        suffixState.hasStartedTextAfter ||
        suffixState.hasStartedThinkingAfter
      )

    return (
      messageSegmentStartsThinking(segment) &&
      (!isStreaming ||
        suffixState.hasStartedTextAfter ||
        suffixState.hasStartedToolActivityAfter)
    )
  }

  const renderMessageRenderSegment = (
    segment: MessageRenderSegment,
    index: number
  ): Nullable<ReactElement> => {
    const suffixState = segmentSuffixStates[index] ?? EmptyMessageSegmentSuffixState

    if (segment.kind !== 'activity-group')
      return renderToolRenderSegment(segment.segment, {
        autoCollapseThinking: shouldAutoCollapseThinkingSegmentFromSuffixState(
          segment,
          suffixState,
          isStreaming
        ),
      })

    const shouldCollapseActivityGroup = shouldCollapseActivityGroupSegmentFromSuffixState(
      segment,
      suffixState,
      isStreaming,
      latestPlanUpdateToolCallId
    )
    const hasFollowingActivityContent =
      suffixState.hasStartedTextAfter ||
      suffixState.hasStartedThinkingAfter ||
      suffixState.hasStartedToolActivityAfter
    const renderActivityGroupChildren = (): ReactNode[] =>
      segment.segments.map((childSegment) => renderToolRenderSegment(childSegment))

    return shouldCollapseActivityGroup ? (
      <ToolActivityDisclosure
        key={segment.key}
        blocks={segment.blocks}
        hasFollowingContent={hasFollowingActivityContent}
      >
        {() => renderActivityGroupChildren()}
      </ToolActivityDisclosure>
    ) : (
      <React.Fragment key={segment.key}>{renderActivityGroupChildren()}</React.Fragment>
    )
  }

  const renderAssistantSegments = (): ReactNode[] => {
    const renderedSegments: ReactNode[] = []
    let inlineActivityRenderers: ActivitySegmentRenderer[] = []
    let inlineActivityBlocks: ToolCallBlockType[] = []
    let inlineActivityAfterToolCallElements: ReactNode[] = []
    let inlineActivityKey: Nullable<string> = null
    let trailingActivityElementRendered = false

    const collectActivityBlocks = (
      segment: MessageRenderSegment,
      targetBlocks: ToolCallBlockType[]
    ): void => collectToolCallBlocksFromMessageRenderSegment(segment, targetBlocks)

    const pushAfterToolCallElements = (segment: MessageRenderSegment): void => {
      renderedSegments.push(
        ...renderAfterToolCallElements(segment, `message-segment:${segment.key}`)
      )
    }

    const flushInlineActivitySegments = (options: { includeTrailing?: boolean } = {}): void => {
      const renderers = [...inlineActivityRenderers]
      const blocks = [...inlineActivityBlocks]
      const afterToolCallElements = [...inlineActivityAfterToolCallElements]
      const key = inlineActivityKey
      const includeTrailingElement = Boolean(
        options.includeTrailing &&
        activityTrailingElement &&
        !trailingActivityElementRendered
      )

      if (renderers.isEmpty && !includeTrailingElement && afterToolCallElements.isEmpty) return

      if (includeTrailingElement) {
        trailingActivityElementRendered = true
      }

      inlineActivityRenderers = []
      inlineActivityBlocks = []
      inlineActivityAfterToolCallElements = []
      inlineActivityKey = null

      const renderSegments = (): ReactNode[] => {
        const segments = renderers.map((renderSegment) => renderSegment()).filter(isPresent)

        if (includeTrailingElement && activityTrailingElement) {
          segments.push(activityTrailingElement)
        }

        return segments
      }

      if (hasFinalSummaryText) {
        renderedSegments.push(
          <ToolActivityDisclosure
            key={`processed-activity:${key ?? renderedSegments.length}`}
            blocks={blocks}
            label={getProcessedActivityDisclosureLabel(blocks, locale, {
              goalCompletionSummary,
              responseDurationMs,
              isRunning: isStreaming,
            })}
          >
            {() => renderSegments()}
          </ToolActivityDisclosure>
        )
        renderedSegments.push(...afterToolCallElements)
        return
      }

      const segments = renderSegments()
      if (segments.isEmpty) {
        renderedSegments.push(...afterToolCallElements)
        return
      }

      if (segments.length === 1) {
        renderedSegments.push(segments[0])
        renderedSegments.push(...afterToolCallElements)
        return
      }

      renderedSegments.push(
        <div
          key={`activity-row:${key ?? renderedSegments.length}`}
          className={styles.toolActivitySummaryRow}
        >
          {segments}
        </div>
      )
      renderedSegments.push(...afterToolCallElements)
    }

    if (hasFinalSummaryText) {
      const processedActivityRenderers: ActivitySegmentRenderer[] = []
      const processedActivityBlocks: ToolCallBlockType[] = []
      let processedActivityAfterToolCallElements: ReactNode[] = []
      let trailingActivityElementRendered = false

      const flushProcessedActivityDisclosure = (): void => {
        if (processedActivityRenderers.isEmpty && processedActivityAfterToolCallElements.isEmpty)
          return

        const renderers = [...processedActivityRenderers]
        const blocks = [...processedActivityBlocks]
        const afterToolCallElements = [...processedActivityAfterToolCallElements]
        const includeTrailingElement = Boolean(
          activityTrailingElement && !trailingActivityElementRendered
        )
        if (includeTrailingElement) {
          trailingActivityElementRendered = true
        }
        processedActivityRenderers.length = 0
        processedActivityBlocks.length = 0
        processedActivityAfterToolCallElements = []

        const renderProcessedActivitySegments = (): ReactNode[] => {
          const segments = renderers.map((renderSegment) => renderSegment()).filter(isPresent)

          if (includeTrailingElement && activityTrailingElement) {
            segments.push(activityTrailingElement)
          }

          return segments
        }

        if (!renderers.isEmpty) {
          renderedSegments.push(
            <ToolActivityDisclosure
              key={`processed-activity:${renderedSegments.length}`}
              blocks={blocks}
              label={getProcessedActivityDisclosureLabel(blocks, locale, {
                goalCompletionSummary,
                responseDurationMs,
                isRunning: isStreaming,
              })}
            >
              {() => renderProcessedActivitySegments()}
            </ToolActivityDisclosure>
          )
        }

        renderedSegments.push(...afterToolCallElements)
      }

      messageRenderSegments.forEach((segment, index) => {
        if (index < processedActivitySummaryBoundaryIndex) {
          if (shouldRenderOutsideProcessedActivityDisclosure(segment)) {
            flushProcessedActivityDisclosure()
            const renderedSegment = renderMessageRenderSegment(segment, index)
            if (renderedSegment) {
              renderedSegments.push(renderedSegment)
            }
            pushAfterToolCallElements(segment)
            return
          }

          processedActivityRenderers.push(() => renderMessageRenderSegment(segment, index))
          collectActivityBlocks(segment, processedActivityBlocks)
          processedActivityAfterToolCallElements.push(
            ...renderAfterToolCallElements(segment, `processed-segment:${segment.key}`)
          )
          return
        }

        const renderedSegment = renderMessageRenderSegment(segment, index)
        if (!renderedSegment) return

        if (
          index === processedActivitySummaryBoundaryIndex &&
          !processedActivityRenderers.isEmpty
        ) {
          flushProcessedActivityDisclosure()
        }

        renderedSegments.push(renderedSegment)
        pushAfterToolCallElements(segment)
      })

      return renderedSegments
    }

    messageRenderSegments.forEach((segment, index) => {
      if (shouldRenderInlineActivitySegment(segment, index)) {
        inlineActivityKey ??= segment.key
        inlineActivityRenderers.push(() => renderMessageRenderSegment(segment, index))
        collectActivityBlocks(segment, inlineActivityBlocks)
        inlineActivityAfterToolCallElements.push(
          ...renderAfterToolCallElements(segment, `inline-segment:${segment.key}`)
        )
        return
      }

      const renderedSegment = renderMessageRenderSegment(segment, index)
      if (!renderedSegment) return

      flushInlineActivitySegments({
        includeTrailing: !inlineActivityRenderers.isEmpty,
      })
      renderedSegments.push(renderedSegment)
      pushAfterToolCallElements(segment)
    })

    flushInlineActivitySegments({ includeTrailing: true })
    return renderedSegments
  }

  return <div className={styles.assistantSegments}>{renderAssistantSegments()}</div>
}

export const AssistantMessageSegments = memo(AssistantMessageSegmentsInner)

AssistantMessageSegments.displayName = 'AssistantMessageSegments'
