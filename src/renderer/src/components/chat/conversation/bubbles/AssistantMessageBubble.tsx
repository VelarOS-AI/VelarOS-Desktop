import { type ReactElement, type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'

import type {
  ChatMessage,
  ChatProviderId,
  ContentBlock,
  SessionLineageContext,
  ToolCallBlock as ToolCallBlockType,
  UserActionCardResult,
  WorkspaceRootEntry,
} from '@velaros/core/types'

import { MessageActionList } from '@components/chat/conversation/actions/MessageActionList'
import { AssistantMessageFooter } from '@components/chat/conversation/bubbles/AssistantMessageFooter'
import { AssistantMessageSegments } from '@components/chat/conversation/bubbles/AssistantMessageSegments'
import { InlineRuntimeNotice } from '@components/chat/conversation/bubbles/InlineRuntimeNotice'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { MessageFileChangeSummary } from '@components/chat/conversation/files/MessageFileChangeSummary'
import {
  buildMessageRenderSegments,
  extractMessageText,
  getStreamingTextSegmentKey,
  getVisibleMessageBlocks,
  type GoalCompletionActivitySummary,
  hasVisibleSegmentContent,
  shouldShowAssistantGeneratedArtifacts,
} from '@components/chat/conversation/models/messageBubbleRenderModel'
import {
  type BrowserScreenshotDisplayMode,
  BrowserScreenshotGroup,
  hasVisibleBrowserScreenshots,
} from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import {
  hasVisibleToolModelImages,
  ToolModelImageGroup,
} from '@components/chat/conversation/tools/ToolModelImageGroup'
import { useChatMessageActionViewModel } from '@hooks/chat/messages/useChatMessageActionViewModel'
import type {
  ChatMessageRunMarker,
  ChatTurnContextSnapshot,
} from '@hooks/chat/runtime/models/chatTypes'
import type {
  ChatInlineNoticeMeta,
  ChatInlineNoticeRuntimeSource,
} from '@utils/chat/chatStatus.utils'
import { estimateAssistantMessageCost } from '@utils/chat/messageCostEstimate.utils'
import { StyleUtils } from '@utils/style/style.utils'
import {
  buildToolRenderSegments,
  isToolActivitySummaryExcludedToolCall,
  type ToolActivitySummaryExclusionPredicate,
  type ToolRenderSegment,
} from '@utils/tool/toolCallRenderGrouping.utils'
import { useI18n } from '@/i18n'
import { useModelPricing } from '@/runtime/pricing/ModelPricingContext'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

const cx = StyleUtils.bindCx(styles)
const EmptyWorkspaceRoots: WorkspaceRootEntry[] = []
const EmptyRuntimeCostContexts: ChatTurnContextSnapshot[] = []

interface TextRevealCompletionState {
  isComplete: boolean
  messageId: string
  segmentKey: Nullable<string>
}

function buildInitialTextRevealCompletionState({
  isStreaming,
  messageId,
  segmentKey,
}: {
  isStreaming: boolean
  messageId: string
  segmentKey: Nullable<string>
}): TextRevealCompletionState {
  return {
    isComplete: !(isStreaming && !!segmentKey),
    messageId,
    segmentKey,
  }
}

function createPlanAwareToolActivityExclusionPredicate(
  latestPlanUpdateToolCallId?: LooseOptional<string>
): ToolActivitySummaryExclusionPredicate {
  return (block) => {
    const isExcluded = isToolActivitySummaryExcludedToolCall(block)

    if (block.toolName === 'update_plan')
      return latestPlanUpdateToolCallId
        ? block.toolCallId === latestPlanUpdateToolCallId
        : isExcluded

    return isExcluded
  }
}

function getLastTextSegmentKey(segments: readonly ToolRenderSegment[]): string | undefined {
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index]
    if (segment?.kind === 'block' && segment.block.type === 'text') return segment.key
  }

  return undefined
}

export function AssistantMessageBubble({
  browserScreenshotDisplayMode = 'original',
  message,
  sessionId,
  sessionLineage,
  questionMessage = null,
  isStreaming = false,
  runMarker = null,
  inlineNotice = null,
  inlineNoticeRuntimeSource = null,
  showToolDetails = true,
  hidePlanToolBlocks = false,
  hideGoalToolBlocks = false,
  planUpdateIndexByToolCallId,
  latestPlanUpdateToolCallId,
  activeWorkspaceRoot = null,
  workspaceRoots = EmptyWorkspaceRoots,
  canShowFileChangeSummary = true,
  billingModel = null,
  runtimeCostContexts = EmptyRuntimeCostContexts,
  goalCompletionSummary = null,
  activityLeadingElement = null,
  renderAfterToolCall,
  onOpenBrowserLink,
  onOpenFileChange,
  onOpenWorkspacePath,
  onReviewFileChanges,
  activeUserActionCardIds,
  onResolveUserActionCard,
  onTranslateThinkingBlock,
}: {
  browserScreenshotDisplayMode?: BrowserScreenshotDisplayMode
  message: ChatMessage
  sessionId: string
  sessionLineage?: LooseOptional<SessionLineageContext>
  questionMessage?: LooseOptional<ChatMessage>
  isStreaming?: boolean
  runMarker?: LooseOptional<ChatMessageRunMarker>
  inlineNotice?: LooseOptional<ChatInlineNoticeMeta>
  inlineNoticeRuntimeSource?: LooseOptional<ChatInlineNoticeRuntimeSource>
  showToolDetails?: boolean
  hidePlanToolBlocks?: boolean
  hideGoalToolBlocks?: boolean
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
  latestPlanUpdateToolCallId?: LooseOptional<string>
  activeWorkspaceRoot?: LooseOptional<string>
  workspaceRoots?: WorkspaceRootEntry[]
  canShowFileChangeSummary?: boolean
  billingModel?: LooseOptional<{
    provider: ChatProviderId
    model: string
  }>
  runtimeCostContexts?: ChatTurnContextSnapshot[]
  goalCompletionSummary?: LooseOptional<GoalCompletionActivitySummary>
  activityLeadingElement?: LooseOptional<ReactElement>
  renderAfterToolCall?: (block: ToolCallBlockType) => Nullable<ReactNode>
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  activeUserActionCardIds?: readonly string[]
  onResolveUserActionCard?: (request: UserActionCardResult) => void | Promise<void>
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
}): Nullable<ReactElement> {
  const { t, locale } = useI18n()
  const { catalog: pricingCatalog } = useModelPricing()
  const copyText = useMemo(() => extractMessageText(message), [message])
  const blockIndexByRef = useMemo(() => {
    const nextBlockIndexByRef = new Map<ContentBlock, number>()

    for (let index = 0; index < message.blocks.length; index += 1) {
      const block = message.blocks[index]
      if (block) nextBlockIndexByRef.set(block, index)
    }

    return nextBlockIndexByRef
  }, [message.blocks])
  const getBlockIndex = useCallback(
    (block: ContentBlock) => blockIndexByRef.get(block),
    [blockIndexByRef]
  )
  const questionText = useMemo(
    () => (questionMessage ? extractMessageText(questionMessage) : ''),
    [questionMessage]
  )
  const answerCostEstimate = useMemo(
    () =>
      billingModel
        ? estimateAssistantMessageCost({
            provider: billingModel.provider,
            model: billingModel.model,
            pricingCatalog,
            question: questionText,
            answer: copyText,
            turnContexts: runtimeCostContexts,
          })
        : null,
    [
      billingModel?.model,
      billingModel?.provider,
      copyText,
      pricingCatalog,
      questionText,
      runtimeCostContexts,
    ]
  )
  const {
    actionRows,
    formatPathForDisplay: formatMessagePathForDisplay,
    hasActionItems,
    openPathInLight,
  } = useChatMessageActionViewModel({
    activeWorkspaceRoot,
    message,
    onOpenWorkspacePath,
    sessionId,
    workspaceRoots,
  })
  const {
    messageRenderSegments,
    visibleBlocks,
    hasVisibleToolBlocks,
    hasRenderableContent,
    lastTextSegmentKey,
    streamingTextSegmentKey,
  } = useMemo(() => {
    const visibleBlocks = getVisibleMessageBlocks(message, showToolDetails, {
      hidePlanToolBlocks,
      hideGoalToolBlocks,
      activeUserActionCardIds,
    })
    const isPlanAwareToolActivityExcluded = createPlanAwareToolActivityExclusionPredicate(
      latestPlanUpdateToolCallId
    )
    const nextRenderableSegments = buildToolRenderSegments(visibleBlocks, undefined, {
      isToolActivitySummaryExcludedToolCall: isPlanAwareToolActivityExcluded,
    })

    return {
      messageRenderSegments: buildMessageRenderSegments(nextRenderableSegments, {
        isToolActivitySummaryExcludedToolCall: isPlanAwareToolActivityExcluded,
      }),
      visibleBlocks,
      hasVisibleToolBlocks: visibleBlocks.some((block) => block.type === 'tool-call'),
      hasRenderableContent: nextRenderableSegments.some(hasVisibleSegmentContent),
      lastTextSegmentKey: getLastTextSegmentKey(nextRenderableSegments),
      streamingTextSegmentKey: getStreamingTextSegmentKey(nextRenderableSegments),
    }
  }, [
    activeUserActionCardIds,
    hideGoalToolBlocks,
    hidePlanToolBlocks,
    latestPlanUpdateToolCallId,
    message,
    showToolDetails,
  ])
  const textRevealSegmentKey = streamingTextSegmentKey ?? null
  const [textRevealCompletionState, setTextRevealCompletionState] =
    useState<TextRevealCompletionState>(() =>
      buildInitialTextRevealCompletionState({
        isStreaming,
        messageId: message.id,
        segmentKey: textRevealSegmentKey,
      })
    )
  const isCurrentTextRevealCompletionState =
    textRevealCompletionState.messageId === message.id &&
    textRevealCompletionState.segmentKey === textRevealSegmentKey
  const isTextRevealComplete = isCurrentTextRevealCompletionState
    ? textRevealCompletionState.isComplete
    : !(isStreaming && !!textRevealSegmentKey)

  useEffect(() => {
    setTextRevealCompletionState((current) => {
      const matches =
        current.messageId === message.id && current.segmentKey === textRevealSegmentKey

      if (isStreaming && textRevealSegmentKey) {
        if (matches && !current.isComplete) return current

        return {
          isComplete: false,
          messageId: message.id,
          segmentKey: textRevealSegmentKey,
        }
      }

      if (!textRevealSegmentKey) {
        if (matches && current.isComplete) return current

        return {
          isComplete: true,
          messageId: message.id,
          segmentKey: textRevealSegmentKey,
        }
      }

      if (matches) return current

      return {
        isComplete: true,
        messageId: message.id,
        segmentKey: textRevealSegmentKey,
      }
    })
  }, [isStreaming, message.id, textRevealSegmentKey])

  const handleStreamingTextRevealStateChange = useCallback(
    ({ isComplete, segmentKey }: { segmentKey: string; isComplete: boolean }): void => {
      setTextRevealCompletionState((current) => {
        const nextState: TextRevealCompletionState = {
          isComplete,
          messageId: message.id,
          segmentKey,
        }

        return current.messageId === nextState.messageId &&
          current.segmentKey === nextState.segmentKey &&
          current.isComplete === nextState.isComplete
          ? current
          : nextState
      })
    },
    [message.id]
  )
  const hasBrowserScreenshotGroup = useMemo(
    () => hasVisibleBrowserScreenshots(visibleBlocks),
    [visibleBlocks]
  )
  const hasToolModelImageGroup = useMemo(
    () => hasVisibleToolModelImages(visibleBlocks),
    [visibleBlocks]
  )
  const activityTrailingElement = useMemo(() => {
    const elements: ReactElement[] = []

    if (hasBrowserScreenshotGroup) {
      elements.push(
        <BrowserScreenshotGroup
          key="browser-screenshots"
          blocks={visibleBlocks}
          displayMode={browserScreenshotDisplayMode}
          sessionId={sessionId}
        />
      )
    }

    if (hasToolModelImageGroup) {
      elements.push(<ToolModelImageGroup key="tool-model-images" blocks={visibleBlocks} />)
    }

    return elements.isEmpty ? null : <>{elements}</>
  }, [
    browserScreenshotDisplayMode,
    hasBrowserScreenshotGroup,
    hasToolModelImageGroup,
    sessionId,
    visibleBlocks,
  ])
  const showInlineNotice =
    !!inlineNotice && (!hasRenderableContent || inlineNotice.tone === 'running')
  const showGeneratedArtifacts = shouldShowAssistantGeneratedArtifacts({
    isStreaming,
    isTextRevealComplete,
    runMarker,
  })
  const generatedActivityTrailingElement = showGeneratedArtifacts ? activityTrailingElement : null
  const hasVisibleActionItems = hasActionItems && showGeneratedArtifacts

  if (
    !hasRenderableContent &&
    !hasVisibleActionItems &&
    !showInlineNotice &&
    !activityLeadingElement
  )
    return null

  return (
    <div
      className={cx('root', 'assistant', hasVisibleToolBlocks && 'assistantWithTools')}
      data-message-id={message.id}
      data-message-role={message.role}
    >
      <div className={cx('assistantRow', hasVisibleToolBlocks && 'assistantRowWithTools')}>
        <div className={cx('assistantBubble', hasVisibleToolBlocks && 'assistantBubbleWithTools')}>
          <AssistantMessageSegments
            messageRenderSegments={messageRenderSegments}
            isStreaming={isStreaming}
            messageId={message.id}
            lastTextSegmentKey={lastTextSegmentKey}
            streamingTextSegmentKey={streamingTextSegmentKey}
            sessionId={sessionId}
            runMarker={runMarker}
            planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
            getBlockIndex={getBlockIndex}
            formatPathForDisplay={formatMessagePathForDisplay}
            onOpenBrowserLink={onOpenBrowserLink}
            onOpenWorkspacePath={openPathInLight}
            activeUserActionCardIds={activeUserActionCardIds}
            onResolveUserActionCard={onResolveUserActionCard}
            onTranslateThinkingBlock={onTranslateThinkingBlock}
            onStreamingTextRevealStateChange={handleStreamingTextRevealStateChange}
            goalCompletionSummary={goalCompletionSummary}
            questionMessage={questionMessage}
            activityLeadingElement={activityLeadingElement}
            activityTrailingElement={generatedActivityTrailingElement}
            renderAfterToolCall={renderAfterToolCall}
          />

          {canShowFileChangeSummary && showGeneratedArtifacts && (
            <MessageFileChangeSummary
              message={message}
              runMarker={runMarker}
              sessionId={sessionId}
              formatPathForDisplay={formatMessagePathForDisplay}
              onOpenEntry={onOpenFileChange}
              onReviewEntries={onReviewFileChanges}
            />
          )}

          {hasActionItems && showGeneratedArtifacts && (
            <MessageActionList rows={actionRows} revealLabel={t('chat.openContainingFolder')} />
          )}

          {showInlineNotice && (
            <InlineRuntimeNotice notice={inlineNotice} runtimeSource={inlineNoticeRuntimeSource} />
          )}
        </div>
        {showGeneratedArtifacts && (
          <AssistantMessageFooter
            message={message}
            sessionId={sessionId}
            sessionLineage={sessionLineage}
            questionMessage={questionMessage}
            questionText={questionText}
            answerText={copyText}
            answerCostEstimate={answerCostEstimate}
            copyLabel={t('chat.copyAnswer')}
            copiedLabel={t('chat.codeBlockCopied')}
            locale={locale}
          />
        )}
      </div>
    </div>
  )
}
