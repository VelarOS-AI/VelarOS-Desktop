import React, { type ReactElement, type ReactNode } from 'react'

import type {
  ContentBlock,
  ToolCallBlock as ToolCallBlockType,
  UserActionCardResult,
} from '@shared/types'
import { MessageContentBlock } from '@components/chat/conversation/markdown/MessageContentBlock'
import {
  getProcessedActivityDisclosureLabel,
  getProcessedActivitySummaryBoundaryIndex,
  hasStartedTextAfterSegment,
  hasStartedThinkingAfterSegment,
  hasStartedToolActivityAfterSegment,
  type GoalCompletionActivitySummary,
  type MessageRenderSegment,
  shouldAutoCollapseThinkingSegment,
  shouldCollapseActivityGroupSegment,
} from '@components/chat/conversation/models/messageBubbleRenderModel'
import {
  MergedToolCallRow,
  ToolActivityDisclosure,
  ToolCallGroup,
} from '@components/chat/conversation/tools/MessageToolActivity'
import type { ChatMessageRunMarker } from '@hooks/chat'
import type { ToolRenderSegment } from '@utils/tool/toolCallRenderGrouping.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

export function AssistantMessageSegments({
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
}: {
  messageRenderSegments: MessageRenderSegment[]
  isStreaming: boolean
  messageId: string
  lastTextSegmentKey?: string
  streamingTextSegmentKey?: LooseOptional<string>
  sessionId: string
  runMarker?: LooseOptional<ChatMessageRunMarker>
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
  latestPlanUpdateToolCallId?: LooseOptional<string>
  getBlockIndex?: (block: ContentBlock) => number | undefined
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
  activityTrailingElement?: LooseOptional<ReactElement>
  goalCompletionSummary?: LooseOptional<GoalCompletionActivitySummary>
}): ReactElement {
  const { locale } = useI18n()
  const processedActivitySummaryBoundaryIndex =
    getProcessedActivitySummaryBoundaryIndex(messageRenderSegments)
  const hasFinalSummaryText = processedActivitySummaryBoundaryIndex > 0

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
          showStreamingCaret={segment.key === streamingTextSegmentKey}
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
  ): boolean =>
    segment.kind === 'activity-group'
      ? !isStreaming ||
        hasStartedTextAfterSegment(messageRenderSegments, index) ||
        hasStartedThinkingAfterSegment(messageRenderSegments, index)
      : segment.segment.kind === 'block' &&
          segment.segment.block.type === 'thinking' &&
          !segment.segment.block.text.isBlank &&
          (!isStreaming ||
            hasStartedTextAfterSegment(messageRenderSegments, index) ||
            hasStartedToolActivityAfterSegment(messageRenderSegments, index))

  const renderMessageRenderSegment = (
    segment: MessageRenderSegment,
    index: number
  ): Nullable<ReactElement> => {
    if (segment.kind !== 'activity-group') return renderToolRenderSegment(segment.segment, {
        autoCollapseThinking: shouldAutoCollapseThinkingSegment(
          messageRenderSegments,
          index,
          isStreaming
        ),
      })

    const shouldCollapseActivityGroup = shouldCollapseActivityGroupSegment(
      messageRenderSegments,
      index,
      isStreaming,
      latestPlanUpdateToolCallId
    )
    const children = segment.segments.map((childSegment) => renderToolRenderSegment(childSegment))

    return shouldCollapseActivityGroup ? (
      <ToolActivityDisclosure key={segment.key} blocks={segment.blocks}>
        {children}
      </ToolActivityDisclosure>
    ) : (
      <React.Fragment key={segment.key}>{children}</React.Fragment>
    )
  }

  const renderAssistantSegments = (): ReactNode[] => {
    const renderedSegments: ReactNode[] = []
    let inlineActivitySegments: ReactElement[] = []
    let inlineActivityBlocks: ToolCallBlockType[] = []
    let inlineActivityKey: Nullable<string> = null
    let trailingActivityElementRendered = false

    const flushInlineActivitySegments = (options: { includeTrailing?: boolean } = {}): void => {
      const segments = [...inlineActivitySegments]
      if (
        options.includeTrailing &&
        activityTrailingElement &&
        !trailingActivityElementRendered
      ) {
        segments.push(activityTrailingElement)
        trailingActivityElementRendered = true
      }

      if (segments.isEmpty) return

      if (hasFinalSummaryText) {
        renderedSegments.push(
          <ToolActivityDisclosure
            key={`processed-activity:${inlineActivityKey ?? renderedSegments.length}`}
            blocks={inlineActivityBlocks}
            label={getProcessedActivityDisclosureLabel(inlineActivityBlocks, locale, {
              goalCompletionSummary,
            })}
          >
            {segments}
          </ToolActivityDisclosure>
        )
      } else if (segments.length === 1) {
        renderedSegments.push(segments[0])
      } else {
        renderedSegments.push(
          <div
            key={`activity-row:${inlineActivityKey ?? renderedSegments.length}`}
            className={styles.toolActivitySummaryRow}
          >
            {segments}
          </div>
        )
      }

      inlineActivitySegments = []
      inlineActivityBlocks = []
      inlineActivityKey = null
    }

    if (hasFinalSummaryText) {
      const processedActivitySegments: ReactNode[] = []
      const processedActivityBlocks: ToolCallBlockType[] = []
      let trailingActivityElementRendered = false

      messageRenderSegments.forEach((segment, index) => {
        const renderedSegment = renderMessageRenderSegment(segment, index)
        if (!renderedSegment) return

        if (index < processedActivitySummaryBoundaryIndex) {
          processedActivitySegments.push(renderedSegment)
          if (segment.kind === 'activity-group') {
            processedActivityBlocks.push(...segment.blocks)
          } else if (
            segment.segment.kind === 'block' &&
            segment.segment.block.type === 'tool-call'
          ) {
            processedActivityBlocks.push(segment.segment.block)
          }
          return
        }

        if (
          index === processedActivitySummaryBoundaryIndex &&
          !processedActivitySegments.isEmpty
        ) {
          if (activityTrailingElement && !trailingActivityElementRendered) {
            processedActivitySegments.push(activityTrailingElement)
            trailingActivityElementRendered = true
          }
          renderedSegments.push(
            <ToolActivityDisclosure
              key="processed-activity:summary"
              blocks={processedActivityBlocks}
              label={getProcessedActivityDisclosureLabel(processedActivityBlocks, locale, {
                goalCompletionSummary,
              })}
            >
              {processedActivitySegments}
            </ToolActivityDisclosure>
          )
        }

        renderedSegments.push(renderedSegment)
      })

      return renderedSegments
    }

    messageRenderSegments.forEach((segment, index) => {
      const renderedSegment = renderMessageRenderSegment(segment, index)

      if (!renderedSegment) return

      if (shouldRenderInlineActivitySegment(segment, index)) {
        inlineActivityKey ??= segment.key
        inlineActivitySegments.push(renderedSegment)
        if (segment.kind === 'activity-group') {
          inlineActivityBlocks.push(...segment.blocks)
        }
        return
      }

      flushInlineActivitySegments({
        includeTrailing: !inlineActivitySegments.isEmpty,
      })
      renderedSegments.push(renderedSegment)
    })

    flushInlineActivitySegments({ includeTrailing: true })
    return renderedSegments
  }

  return <div className={styles.assistantSegments}>{renderAssistantSegments()}</div>
}
