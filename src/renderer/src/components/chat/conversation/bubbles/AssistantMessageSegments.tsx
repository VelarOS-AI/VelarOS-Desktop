import React, { type ReactElement, type ReactNode } from 'react'

import { MessageContentBlock } from '@components/chat/conversation/markdown/MessageContentBlock'
import {
  hasStartedTextAfterSegment,
  type MessageRenderSegment,
  messageSegmentHasSupersededPlanUpdate,
  shouldAutoCollapseThinkingSegment,
} from '@components/chat/conversation/models/messageBubbleRenderModel'
import {
  MergedToolCallRow,
  ToolActivityDisclosure,
  ToolCallGroup,
} from '@components/chat/conversation/tools/MessageToolActivity'
import type { ChatMessageRunMarker } from '@hooks/chat'
import type { ToolRenderSegment } from '@utils/tool/toolCallRenderGrouping.utils'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

export function AssistantMessageSegments({
  messageRenderSegments,
  isStreaming,
  lastTextSegmentKey,
  streamingTextSegmentKey,
  sessionId,
  runMarker = null,
  planUpdateIndexByToolCallId,
  latestPlanUpdateToolCallId,
  formatPathForDisplay,
  onOpenBrowserLink,
}: {
  messageRenderSegments: MessageRenderSegment[]
  isStreaming: boolean
  lastTextSegmentKey?: string
  streamingTextSegmentKey?: LooseOptional<string>
  sessionId: string
  runMarker?: LooseOptional<ChatMessageRunMarker>
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
  latestPlanUpdateToolCallId?: LooseOptional<string>
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
}): ReactElement {
  const renderToolRenderSegment = (
    segment: ToolRenderSegment,
    options: { autoCollapseThinking?: boolean } = {}
  ): Nullable<ReactElement> => {
    if (segment.kind === 'tool-group') {
      return (
        <ToolCallGroup
          key={segment.key}
          blocks={segment.blocks}
          sessionId={sessionId}
          planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
          formatPathForDisplay={formatPathForDisplay}
        />
      )
    }

    if (segment.kind === 'merged-tool') {
      return (
        <MergedToolCallRow
          key={segment.key}
          group={segment.group}
          sessionId={sessionId}
          planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
          formatPathForDisplay={formatPathForDisplay}
        />
      )
    }

    const planUpdateIndex =
      segment.block.type === 'tool-call'
        ? planUpdateIndexByToolCallId?.get(segment.block.toolCallId)
        : undefined

    return (
      <React.Fragment key={segment.key}>
        <MessageContentBlock
          block={segment.block}
          isStreaming={isStreaming}
          autoCollapseThinking={options.autoCollapseThinking}
          showStreamingCaret={segment.key === streamingTextSegmentKey}
          sessionId={sessionId}
          runMarker={
            !isStreaming && runMarker && segment.key === lastTextSegmentKey ? runMarker : null
          }
          planUpdateIndex={planUpdateIndex}
          formatPathForDisplay={formatPathForDisplay}
          onOpenBrowserLink={onOpenBrowserLink}
        />
      </React.Fragment>
    )
  }

  const shouldRenderInlineActivitySegment = (
    segment: MessageRenderSegment,
    index: number
  ): boolean => {
    if (segment.kind === 'activity-group') {
      return !isStreaming || hasStartedTextAfterSegment(messageRenderSegments, index)
    }

    return (
      segment.segment.kind === 'block' &&
      segment.segment.block.type === 'thinking' &&
      !segment.segment.block.text.isBlank &&
      (!isStreaming || hasStartedTextAfterSegment(messageRenderSegments, index))
    )
  }

  const renderMessageRenderSegment = (
    segment: MessageRenderSegment,
    index: number
  ): Nullable<ReactElement> => {
    if (segment.kind !== 'activity-group') {
      return renderToolRenderSegment(segment.segment, {
        autoCollapseThinking: shouldAutoCollapseThinkingSegment(
          messageRenderSegments,
          index,
          isStreaming
        ),
      })
    }

    const shouldCollapseActivityGroup =
      !isStreaming ||
      hasStartedTextAfterSegment(messageRenderSegments, index) ||
      messageSegmentHasSupersededPlanUpdate(segment, latestPlanUpdateToolCallId)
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
    let inlineActivityKey: Nullable<string> = null

    const flushInlineActivitySegments = (): void => {
      if (inlineActivitySegments.isEmpty) {
        return
      }

      if (inlineActivitySegments.length === 1) {
        renderedSegments.push(inlineActivitySegments[0])
      } else {
        renderedSegments.push(
          <div
            key={`activity-row:${inlineActivityKey ?? renderedSegments.length}`}
            className={styles.toolActivitySummaryRow}
          >
            {inlineActivitySegments}
          </div>
        )
      }

      inlineActivitySegments = []
      inlineActivityKey = null
    }

    messageRenderSegments.forEach((segment, index) => {
      const renderedSegment = renderMessageRenderSegment(segment, index)

      if (!renderedSegment) {
        return
      }

      if (shouldRenderInlineActivitySegment(segment, index)) {
        inlineActivityKey ??= segment.key
        inlineActivitySegments.push(renderedSegment)
        return
      }

      flushInlineActivitySegments()
      renderedSegments.push(renderedSegment)
    })

    flushInlineActivitySegments()
    return renderedSegments
  }

  return <div className={styles.assistantSegments}>{renderAssistantSegments()}</div>
}
