import React, {
  memo,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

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
  shouldRenderSegmentOutsideProcessedActivityDisclosure,
  shouldShowAssistantTailRunMarker,
  shouldUseProcessedActivitySummaryBoundary,
} from '@components/chat/conversation/models/messageBubbleRenderModel'
import {
  MergedToolCallRow,
  preloadToolActivityRenderer,
  ToolActivityDisclosure,
  ToolCallGroup,
} from '@components/chat/conversation/tools/MessageToolActivity'
import type { ChatMessageRunMarker } from '@hooks/chat/runtime/models/chatTypes'
import type { ToolRenderSegment } from '@utils/tool/toolCallRenderGrouping.utils'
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

function shouldRenderActivityGroupDisclosure(segment: MessageRenderSegment): boolean {
  return segment.kind === 'activity-group' && !segment.blocks.isEmpty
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
  isTextRevealComplete,
  sessionId,
  runMarker = null,
  planUpdateIndexByToolCallId,
  getBlockIndex,
  formatPathForDisplay,
  onOpenBrowserLink,
  onOpenWorkspacePath,
  activeUserActionCardIds,
  onResolveUserActionCard,
  onTranslateThinkingBlock,
  onStreamingTextRevealStateChange,
  activityLeadingElement = null,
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
  isTextRevealComplete: boolean
  sessionId: string
  runMarker?: LooseOptional<ChatMessageRunMarker>
  questionMessage?: LooseOptional<ChatMessage>
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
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
  onStreamingTextRevealStateChange?: (request: {
    segmentKey: string
    isComplete: boolean
  }) => void
  activityLeadingElement?: LooseOptional<ReactElement>
  activityTrailingElement?: LooseOptional<ReactElement>
  goalCompletionSummary?: LooseOptional<GoalCompletionActivitySummary>
  renderAfterToolCall?: (block: ToolCallBlockType) => Nullable<ReactNode>
}): ReactElement {
  const { locale } = useI18n()
  const recentlyStreamingMessageIdRef = useRef<Nullable<string>>(null)
  const [, setCompletedStreamingThinkingSegmentKeys] =
    useState<ReadonlySet<string>>(() => new Set())
  const [consumedScheduledTaskProposalIds, setConsumedScheduledTaskProposalIds] =
    useState<ReadonlySet<string>>(() => new Set())
  const shouldRevealStreamingText =
    isStreaming || recentlyStreamingMessageIdRef.current === messageId
  const showTailRunMarker = shouldShowAssistantTailRunMarker({
    isStreaming,
    isTextRevealComplete,
    runMarker,
  })

  useEffect(() => {
    if (isStreaming) {
      recentlyStreamingMessageIdRef.current = messageId
      return
    }

    if (recentlyStreamingMessageIdRef.current === messageId) {
      recentlyStreamingMessageIdRef.current = null
    }
  }, [isStreaming, messageId])

  useEffect(() => {
    if (!isStreaming) return

    void preloadToolActivityRenderer()
  }, [isStreaming])

  useEffect(() => {
    setCompletedStreamingThinkingSegmentKeys(new Set())
    setConsumedScheduledTaskProposalIds(new Set())
  }, [messageId])

  useEffect(() => {
    if (isStreaming) return

    setCompletedStreamingThinkingSegmentKeys((current) =>
      current.size === 0 ? current : new Set()
    )
  }, [isStreaming])

  const onStreamingThinkingRevealStateChange = useCallback(
    ({ segmentKey, isComplete }: { segmentKey: string; isComplete: boolean }): void => {
      setCompletedStreamingThinkingSegmentKeys((current) => {
        const hasKey = current.has(segmentKey)
        if (hasKey === isComplete) return current

        const next = new Set(current)
        if (isComplete) {
          next.add(segmentKey)
        } else {
          next.delete(segmentKey)
        }
        return next
      })
    },
    []
  )
  const onScheduledTaskProposalConsumed = useCallback((proposalId: string): void => {
    setConsumedScheduledTaskProposalIds((current) => {
      if (current.has(proposalId)) return current

      const next = new Set(current)
      next.add(proposalId)
      return next
    })
  }, [])

  // 不再因「思考块还在流式揭示」而隐藏其后的工具调用/内容——用户明确不需要这种隐藏。
  // 思考块自身仍按流式动画揭示，但下方的工具卡与文本照常即时展示。
  const visibleMessageRenderSegments = messageRenderSegments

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
    () => getProcessedActivitySummaryBoundaryIndex(visibleMessageRenderSegments),
    [visibleMessageRenderSegments]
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
  const shouldAutoCollapseProcessedActivity =
    !isStreaming && recentlyStreamingMessageIdRef.current === messageId
  const segmentSuffixStates = useMemo(
    () => buildMessageSegmentSuffixStates(visibleMessageRenderSegments),
    [visibleMessageRenderSegments]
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
        ? [
            <React.Fragment key={`${keyPrefix}:after-tool:${block.toolCallId}`}>
              {element}
            </React.Fragment>,
          ]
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

    const planUpdateIndex = optionalWhenLazy(segment.block.type === 'tool-call', () =>
      planUpdateIndexByToolCallId?.get(
        (segment.block as Extract<ContentBlock, { type: 'tool-call' }>).toolCallId
      )
    )

    return (
      <React.Fragment key={segment.key}>
        <MessageContentBlock
          block={segment.block}
          isStreaming={isStreaming}
          autoCollapseThinking={options.autoCollapseThinking}
          animateStreamingText={
            shouldRevealStreamingText && segment.key === streamingTextSegmentKey
          }
          sessionId={sessionId}
          messageId={messageId}
          runMarker={
            showTailRunMarker && runMarker && segment.key === lastTextSegmentKey ? runMarker : null
          }
          planUpdateIndex={planUpdateIndex}
          blockIndex={getBlockIndex?.(segment.block)}
          formatPathForDisplay={formatPathForDisplay}
          onOpenBrowserLink={onOpenBrowserLink}
          onOpenWorkspacePath={onOpenWorkspacePath}
          activeUserActionCardIds={activeUserActionCardIds}
          onResolveUserActionCard={onResolveUserActionCard}
          consumedScheduledTaskProposalIds={consumedScheduledTaskProposalIds}
          onScheduledTaskProposalConsumed={onScheduledTaskProposalConsumed}
          onTranslateThinkingBlock={onTranslateThinkingBlock}
          streamingTextRevealSegmentKey={
            segment.block.type === 'text' ? segment.key : undefined
          }
          onStreamingTextRevealStateChange={onStreamingTextRevealStateChange}
          streamingThinkingSegmentKey={
            segment.block.type === 'thinking' ? segment.key : undefined
          }
          onStreamingThinkingRevealStateChange={onStreamingThinkingRevealStateChange}
        />
      </React.Fragment>
    )
  }

  const shouldRenderInlineActivitySegment = (
    segment: MessageRenderSegment,
    index: number
  ): boolean => {
    const suffixState = segmentSuffixStates[index] ?? EmptyMessageSegmentSuffixState

    if (isStreaming && messageSegmentStartsThinking(segment)) return false

    if (segment.kind === 'activity-group')
      return !isStreaming || suffixState.hasStartedTextAfter || suffixState.hasStartedThinkingAfter

    return (
      messageSegmentStartsThinking(segment) &&
      (!isStreaming || suffixState.hasStartedTextAfter || suffixState.hasStartedToolActivityAfter)
    )
  }

  const renderMessageRenderSegment = (segment: MessageRenderSegment): Nullable<ReactElement> => {
    if (segment.kind !== 'activity-group') return renderToolRenderSegment(segment.segment)

    const renderActivityGroupChildren = (): ReactNode[] =>
      segment.segments.map((childSegment) => renderToolRenderSegment(childSegment))

    return shouldRenderActivityGroupDisclosure(segment) ? (
      <ToolActivityDisclosure
        key={segment.key}
        blocks={segment.blocks}
        defaultExpanded={isStreaming}
        keepExpanded={isStreaming}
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
    let activityLeadingElementRendered = false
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

    if (!hasFinalSummaryText && activityLeadingElement) {
      activityLeadingElementRendered = true
      renderedSegments.push(
        <React.Fragment key="activity-leading">{activityLeadingElement}</React.Fragment>
      )
    }

    const flushInlineActivitySegments = (options: { includeTrailing?: boolean } = {}): void => {
      const renderers = [...inlineActivityRenderers]
      const blocks = [...inlineActivityBlocks]
      const afterToolCallElements = [...inlineActivityAfterToolCallElements]
      const key = inlineActivityKey
      const includeTrailingElement = !!(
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
          segments.push(
            <React.Fragment key="activity-trailing">{activityTrailingElement}</React.Fragment>
          )
        }

        return segments
      }

      if (hasFinalSummaryText) {
        renderedSegments.push(
          <ToolActivityDisclosure
            key={`processed-activity:${key ?? renderedSegments.length}`}
            blocks={blocks}
            autoCollapseOnMount={shouldAutoCollapseProcessedActivity}
            label={getProcessedActivityDisclosureLabel(blocks, locale, {
              goalCompletionSummary,
              responseDurationMs,
            })}
            isRunning={false}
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
      let processedActivityKey: Nullable<string> = null
      let trailingActivityElementRendered = false

      const hasPendingProcessedActivity = (): boolean =>
        !processedActivityRenderers.isEmpty ||
        !!(activityLeadingElement && !activityLeadingElementRendered)

      const flushProcessedActivityDisclosure = (): void => {
        if (!hasPendingProcessedActivity() && processedActivityAfterToolCallElements.isEmpty) return

        const renderers = [...processedActivityRenderers]
        const blocks = [...processedActivityBlocks]
        const afterToolCallElements = [...processedActivityAfterToolCallElements]
        const key = processedActivityKey
        const includeLeadingElement = !!(activityLeadingElement && !activityLeadingElementRendered)
        const includeTrailingElement = !!(
          activityTrailingElement && !trailingActivityElementRendered
        )
        if (includeLeadingElement) {
          activityLeadingElementRendered = true
        }
        if (includeTrailingElement) {
          trailingActivityElementRendered = true
        }
        processedActivityRenderers.length = 0
        processedActivityBlocks.length = 0
        processedActivityAfterToolCallElements = []
        processedActivityKey = null

        const renderProcessedActivitySegments = (): ReactNode[] => {
          const segments: ReactNode[] = []

          if (includeLeadingElement && activityLeadingElement) {
            segments.push(
              <React.Fragment key="activity-leading">{activityLeadingElement}</React.Fragment>
            )
          }

          segments.push(...renderers.map((renderSegment) => renderSegment()).filter(isPresent))

          if (includeTrailingElement && activityTrailingElement) {
            segments.push(
              <React.Fragment key="activity-trailing">{activityTrailingElement}</React.Fragment>
            )
          }

          return segments
        }

        if (!renderers.isEmpty || includeLeadingElement) {
          renderedSegments.push(
            <ToolActivityDisclosure
              key={`processed-activity:${key ?? 'unknown'}`}
              blocks={blocks}
              autoCollapseOnMount={shouldAutoCollapseProcessedActivity}
              label={getProcessedActivityDisclosureLabel(blocks, locale, {
                goalCompletionSummary,
                responseDurationMs,
              })}
              isRunning={false}
            >
              {() => renderProcessedActivitySegments()}
            </ToolActivityDisclosure>
          )
        }

        renderedSegments.push(...afterToolCallElements)
      }

      visibleMessageRenderSegments.forEach((segment, index) => {
        if (index < processedActivitySummaryBoundaryIndex) {
          if (
            shouldRenderSegmentOutsideProcessedActivityDisclosure(segment, {
              consumedScheduledTaskProposalIds,
            })
          ) {
            flushProcessedActivityDisclosure()
            const renderedSegment = renderMessageRenderSegment(segment)
            if (renderedSegment) {
              renderedSegments.push(renderedSegment)
            }
            pushAfterToolCallElements(segment)
            return
          }

          processedActivityKey ??= segment.key
          processedActivityRenderers.push(() => renderMessageRenderSegment(segment))
          collectActivityBlocks(segment, processedActivityBlocks)
          processedActivityAfterToolCallElements.push(
            ...renderAfterToolCallElements(segment, `processed-segment:${segment.key}`)
          )
          return
        }

        const renderedSegment = renderMessageRenderSegment(segment)
        if (!renderedSegment) return

        if (index === processedActivitySummaryBoundaryIndex && hasPendingProcessedActivity()) {
          flushProcessedActivityDisclosure()
        }

        renderedSegments.push(renderedSegment)
        pushAfterToolCallElements(segment)
      })

      flushProcessedActivityDisclosure()
      return renderedSegments
    }

    visibleMessageRenderSegments.forEach((segment, index) => {
      if (shouldRenderInlineActivitySegment(segment, index)) {
        inlineActivityKey ??= segment.key
        inlineActivityRenderers.push(() => renderMessageRenderSegment(segment))
        collectActivityBlocks(segment, inlineActivityBlocks)
        inlineActivityAfterToolCallElements.push(
          ...renderAfterToolCallElements(segment, `inline-segment:${segment.key}`)
        )
        return
      }

      const renderedSegment = renderMessageRenderSegment(segment)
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
