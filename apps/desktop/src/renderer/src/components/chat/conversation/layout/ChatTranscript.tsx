import { Fragment, memo, type ReactElement, type ReactNode, useLayoutEffect } from 'react'

import type {
  ChatInlineNoticeMeta,
  ChatInlineNoticeRuntimeSource,
} from '@velaros/conversation-ui'
import type { FileChangeSummaryListEntry } from '@velaros/conversation-ui'
import { type GoalCompletionActivitySummary, MessageBubble } from '@velaros/conversation-ui'
import { toNullable } from '@velaros/core'
import type {
  ChatMessage,
  ChatProviderId,
  ToolCallBlock as ToolCallBlockType,
  UserActionCardResult,
  WorkspaceRootEntry,
} from '@velaros/core/types'

import type { BrowserScreenshotDisplayMode } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import {
  ChatMessageRenderFailureAlert,
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@components/shell/RenderErrorBoundary'
import type {
  ChatMessageRunMarker,
  ChatTurnContextSnapshot,
} from '@hooks/chat/runtime/models/chatTypes'
import type { SectionMetric } from '@utils/dom/scrollBehavior.utils'
import { useModelPricing } from '@/runtime/pricing/ModelPricingContext'

const EmptyRuntimeCostContexts: ChatTurnContextSnapshot[] = []

function markFirstChatTranscriptCommit(): void {
  const performance = globalThis.performance
  if (!performance || performance.getEntriesByName('velaros:chat-transcript:committed').length > 0)
    return

  performance.mark('velaros:chat-transcript:committed')
}

interface ChatTranscriptNavigationState {
  hasPreviousSection: boolean
  hasNextSection: boolean
}

/**
 * 渲染窗口的导航契约：由 useChatTranscriptWindow 实现，ChatScrollNavigator 消费。
 * section = user 消息；窗口内走 DOM 滚动，跨边界时滑动窗口。
 */
export interface ChatTranscriptNavigationHandle {
  getSectionMetrics: () => SectionMetric[]
  getSectionState: () => ChatTranscriptNavigationState
  scrollToSection: (direction: 'previous' | 'next') => boolean
  scrollToEdge: (edge: 'top' | 'bottom') => boolean
}

export interface ChatTranscriptProps {
  browserScreenshotDisplayMode?: BrowserScreenshotDisplayMode
  /** 已经过 useChatTranscriptWindow 切片的窗口消息，全量渲染。 */
  messages: ChatMessage[]
  sessionId: string
  className?: string
  itemClassName?: string
  getQuestionMessage?: (message: ChatMessage) => Nullable<ChatMessage>
  getIsGuidedInput?: (message: ChatMessage) => boolean
  getIsStreaming?: (message: ChatMessage) => boolean
  getRunMarker?: (message: ChatMessage) => Nullable<ChatMessageRunMarker>
  getInlineNotice?: (message: ChatMessage) => Nullable<ChatInlineNoticeMeta>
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
  getRuntimeCostContexts?: (message: ChatMessage) => ChatTurnContextSnapshot[]
  getGoalCompletionSummary?: (message: ChatMessage) => Nullable<GoalCompletionActivitySummary>
  renderActivityLeadingElement?: (message: ChatMessage) => Nullable<ReactElement>
  renderBeforeMessage?: (message: ChatMessage) => Nullable<ReactNode>
  renderAfterMessage?: (message: ChatMessage) => Nullable<ReactNode>
  renderAfterToolCall?: (block: ToolCallBlockType) => Nullable<ReactNode>
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  activeUserActionCardIds?: readonly string[]
  onResolveUserActionCard?: (request: UserActionCardResult) => void | Promise<void>
  onRewindToMessage?: (messageId: string, options?: { restoreFiles?: boolean }) => Promise<void>
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  canRewindToMessage?: boolean
  canChooseRewindFiles?: boolean
}

function ChatTranscriptInner({
  browserScreenshotDisplayMode = 'original',
  messages,
  sessionId,
  className,
  itemClassName,
  getQuestionMessage,
  getIsGuidedInput,
  getIsStreaming,
  getRunMarker,
  getInlineNotice,
  inlineNoticeRuntimeSource = null,
  showToolDetails = true,
  hidePlanToolBlocks = false,
  hiddenPlanToolCallId = null,
  hideGoalToolBlocks = false,
  planUpdateIndexByToolCallId,
  latestPlanUpdateToolCallId,
  activeWorkspaceRoot,
  workspaceRoots,
  canShowFileChangeSummary = true,
  billingModel,
  getRuntimeCostContexts,
  getGoalCompletionSummary,
  renderActivityLeadingElement,
  renderBeforeMessage,
  renderAfterMessage,
  renderAfterToolCall,
  onOpenBrowserLink,
  onOpenFileChange,
  onOpenWorkspacePath,
  onReviewFileChanges,
  activeUserActionCardIds,
  onResolveUserActionCard,
  onRewindToMessage,
  onTranslateThinkingBlock,
  canRewindToMessage,
  canChooseRewindFiles,
}: ChatTranscriptProps): ReactElement {
  // pricing 目录从 shell 边界经此穿过 MessageBubble（包件不直依宿主 ModelPricingContext）。
  const { catalog: pricingCatalog } = useModelPricing()

  useLayoutEffect(() => {
    markFirstChatTranscriptCommit()
  }, [])

  const renderMessageItem = (message: ChatMessage): ReactElement => {
    const inlineNotice = toNullable(getInlineNotice?.(message))

    return (
      <div className={itemClassName} data-chat-message={message.id}>
        {/* 消息级渲染兜底：模型生成内容渲染异常只牺牲该消息；message 引用变化自动重试。 */}
        <RenderErrorBoundary
          scope="chat-message"
          resetKeys={[message]}
          selfHeal={renderErrorSelfHealPort}
          fallback={(error, reset) => (
            <ChatMessageRenderFailureAlert error={error} onRetry={reset} />
          )}
        >
          <MessageBubble
            message={message}
            browserScreenshotDisplayMode={browserScreenshotDisplayMode}
            sessionId={sessionId}
            questionMessage={toNullable(getQuestionMessage?.(message))}
            isGuidedInput={!!getIsGuidedInput?.(message)}
            isStreaming={!!getIsStreaming?.(message)}
            runMarker={toNullable(getRunMarker?.(message))}
            inlineNotice={inlineNotice}
            inlineNoticeRuntimeSource={inlineNotice ? inlineNoticeRuntimeSource : null}
            showToolDetails={showToolDetails}
            hidePlanToolBlocks={hidePlanToolBlocks}
            hiddenPlanToolCallId={hiddenPlanToolCallId}
            hideGoalToolBlocks={hideGoalToolBlocks}
            planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
            latestPlanUpdateToolCallId={latestPlanUpdateToolCallId}
            activeWorkspaceRoot={activeWorkspaceRoot}
            workspaceRoots={workspaceRoots}
            canShowFileChangeSummary={canShowFileChangeSummary}
            billingModel={billingModel}
            pricingCatalog={pricingCatalog}
            runtimeCostContexts={getRuntimeCostContexts?.(message) ?? EmptyRuntimeCostContexts}
            goalCompletionSummary={toNullable(getGoalCompletionSummary?.(message))}
            activityLeadingElement={renderActivityLeadingElement?.(message)}
            renderAfterToolCall={renderAfterToolCall}
            onOpenBrowserLink={onOpenBrowserLink}
            onOpenFileChange={onOpenFileChange}
            onOpenWorkspacePath={onOpenWorkspacePath}
            onReviewFileChanges={onReviewFileChanges}
            activeUserActionCardIds={activeUserActionCardIds}
            onResolveUserActionCard={onResolveUserActionCard}
            onRewindToMessage={onRewindToMessage}
            onTranslateThinkingBlock={onTranslateThinkingBlock}
            canRewindToMessage={canRewindToMessage}
            canChooseRewindFiles={canChooseRewindFiles}
          />
        </RenderErrorBoundary>
      </div>
    )
  }

  return (
    <div className={className} data-chat-transcript={sessionId}>
      {messages.map((message) => {
        const beforeMessage = renderBeforeMessage?.(message)
        const afterMessage = renderAfterMessage?.(message)

        return (
          <Fragment key={message.id}>
            {beforeMessage}
            {renderMessageItem(message)}
            {afterMessage}
          </Fragment>
        )
      })}
    </div>
  )
}

export const ChatTranscript = memo(ChatTranscriptInner)

ChatTranscript.displayName = 'ChatTranscript'
