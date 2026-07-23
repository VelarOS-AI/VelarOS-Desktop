import { type ReactElement, type ReactNode, useCallback, useMemo } from 'react'

import {
  type ChatInlineNoticeMeta,
  type ChatInlineNoticeRuntimeSource,
  useConversationRenderSlots,
} from '@velaros/conversation-ui'
import { isEmpty } from '@velaros/core'
import type {
  ChatMessage,
  ChatProviderId,
  ContentBlock,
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
  getLastTextSegmentKey,
  getStreamingTextSegmentKey,
  getVisibleMessageBlocks,
  type GoalCompletionActivitySummary,
  hasVisibleSegmentContent,
  shouldShowAssistantGeneratedArtifacts,
} from '@components/chat/conversation/models/messageBubbleRenderModel'
import {
  AssistantProviderArtifactGroup,
  hasVisibleAssistantProviderArtifacts,
} from '@components/chat/conversation/tools/AssistantProviderArtifactGroup'
import {
  type BrowserScreenshotDisplayMode,
  hasVisibleBrowserScreenshots,
} from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import {
  hasVisibleToolModelImages,
  ToolModelImageGroup,
} from '@components/chat/conversation/tools/ToolModelImageGroup'
import { useChatThinkingVisibility } from '@hooks/chat/conversation/ChatThinkingVisibilityContext'
import { useChatMessageActionViewModel } from '@hooks/chat/messages/useChatMessageActionViewModel'
import type {
  ChatMessageRunMarker,
  ChatTurnContextSnapshot,
} from '@hooks/chat/runtime/models/chatTypes'
import { estimateAssistantMessageCost } from '@utils/chat/messageCostEstimate.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { getLatestPlanToolCallId } from '@utils/tool/planToolBlock.utils'
import {
  buildToolRenderSegments,
  isToolActivitySummaryExcludedToolCall,
  type ToolActivitySummaryExclusionPredicate,
} from '@utils/tool/toolCallRenderGrouping.utils'
import { useI18n } from '@/i18n'
import { useModelPricing } from '@/runtime/pricing/ModelPricingContext'

import styles from './MessageBubble.module.css'

const cx = StyleUtils.bindCx(styles)
const EmptyWorkspaceRoots: WorkspaceRootEntry[] = []
const EmptyRuntimeCostContexts: ChatTurnContextSnapshot[] = []

function createPlanAwareToolActivityExclusionPredicate(
  latestMessagePlanToolCallId: Nullable<string>
): ToolActivitySummaryExclusionPredicate {
  return (block) => {
    const isExcluded = isToolActivitySummaryExcludedToolCall(block)

    if (block.toolName === 'update_plan')
      return latestMessagePlanToolCallId
        ? block.toolCallId === latestMessagePlanToolCallId
        : isExcluded

    return isExcluded
  }
}

export function AssistantMessageBubble({
  browserScreenshotDisplayMode = 'original',
  message,
  sessionId,
  questionMessage = null,
  isStreaming = false,
  runMarker = null,
  inlineNotice = null,
  inlineNoticeRuntimeSource = null,
  showToolDetails = true,
  hidePlanToolBlocks = false,
  hiddenPlanToolCallId = null,
  hideGoalToolBlocks = false,
  planUpdateIndexByToolCallId,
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
  questionMessage?: LooseOptional<ChatMessage>
  isStreaming?: boolean
  runMarker?: LooseOptional<ChatMessageRunMarker>
  inlineNotice?: LooseOptional<ChatInlineNoticeMeta>
  inlineNoticeRuntimeSource?: LooseOptional<ChatInlineNoticeRuntimeSource>
  showToolDetails?: boolean
  hidePlanToolBlocks?: boolean
  hiddenPlanToolCallId?: LooseOptional<string>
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
  const showThinkingProcess = useChatThinkingVisibility()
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
      hiddenPlanToolCallId,
      hideGoalToolBlocks,
      activeUserActionCardIds,
      showThinkingProcess,
    })
    const isPlanAwareToolActivityExcluded = createPlanAwareToolActivityExclusionPredicate(
      getLatestPlanToolCallId(message.blocks)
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
    hiddenPlanToolCallId,
    message,
    showThinkingProcess,
    showToolDetails,
  ])
  const hasBrowserScreenshotGroup = useMemo(
    () => hasVisibleBrowserScreenshots(visibleBlocks),
    [visibleBlocks]
  )
  const hasToolModelImageGroup = useMemo(
    () => hasVisibleToolModelImages(visibleBlocks),
    [visibleBlocks]
  )
  const hasProviderArtifactGroup = useMemo(
    () => hasVisibleAssistantProviderArtifacts(visibleBlocks),
    [visibleBlocks]
  )
  const slots = useConversationRenderSlots()
  const activityTrailingElement = useMemo(() => {
    const elements: ReactElement[] = []

    if (hasBrowserScreenshotGroup) {
      const browserScreenshotElement = slots.browserScreenshotGroup({
        blocks: visibleBlocks,
        displayMode: browserScreenshotDisplayMode,
        sessionId,
      })
      if (browserScreenshotElement) elements.push(browserScreenshotElement)
    }

    if (hasToolModelImageGroup) {
      elements.push(<ToolModelImageGroup key="tool-model-images" blocks={visibleBlocks} />)
    }

    if (hasProviderArtifactGroup) {
      elements.push(
        <AssistantProviderArtifactGroup
          key="assistant-provider-artifacts"
          blocks={visibleBlocks}
          onOpenBrowserLink={onOpenBrowserLink}
        />
      )
    }

    return isEmpty(elements) ? null : <>{elements}</>
  }, [
    browserScreenshotDisplayMode,
    hasBrowserScreenshotGroup,
    hasProviderArtifactGroup,
    hasToolModelImageGroup,
    onOpenBrowserLink,
    sessionId,
    slots,
    visibleBlocks,
  ])
  const showInlineNotice =
    !!inlineNotice && (!hasRenderableContent || inlineNotice.tone === 'running')
  const showGeneratedArtifacts = shouldShowAssistantGeneratedArtifacts({
    isStreaming,
    runMarker,
  })
  const generatedActivityTrailingElement = showGeneratedArtifacts ? activityTrailingElement : null
  const hasVisibleActionItems = hasActionItems && showGeneratedArtifacts

  if (
    !hasRenderableContent &&
    !hasVisibleActionItems &&
    !showInlineNotice &&
    !activityLeadingElement &&
    !generatedActivityTrailingElement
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
