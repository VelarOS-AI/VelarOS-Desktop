import { Fragment, memo, type ReactElement, type ReactNode, useCallback, useEffect } from 'react'

import type {
  ChatMessage,
  ChatProviderId,
  SessionLineageContext,
  ToolCallBlock as ToolCallBlockType,
  UserActionCardResult,
  WorkspaceRootEntry,
} from '@velaros/core/types'

import { MessageBubble } from '@components/chat/conversation/bubbles/MessageBubble'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import type { GoalCompletionActivitySummary } from '@components/chat/conversation/models/messageBubbleRenderModel'
import type { BrowserScreenshotDisplayMode } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import type {
  ChatMessageRunMarker,
  ChatTurnContextSnapshot,
} from '@hooks/chat/runtime/models/chatTypes'
import type {
  ChatInlineNoticeMeta,
  ChatInlineNoticeRuntimeSource,
} from '@utils/chat/chatStatus.utils'

const EmptyRuntimeCostContexts: ChatTurnContextSnapshot[] = []
const StartupTimingMarks = new Set<string>()

function markStartupTiming(label: string): void {
  if (!import.meta.env.DEV || StartupTimingMarks.has(label)) return

  StartupTimingMarks.add(label)
  performance.mark(`velaros:${label}`)
}

function getChatTranscriptMessageKey(message: ChatMessage): string {
  return message.id
}

interface ChatTranscriptProps {
  browserScreenshotDisplayMode?: BrowserScreenshotDisplayMode
  messages: ChatMessage[]
  sessionId: string
  sessionLineage?: LooseOptional<SessionLineageContext>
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
  renderAfterMessage?: (message: ChatMessage) => Nullable<ReactNode>
  renderAfterToolCall?: (block: ToolCallBlockType) => Nullable<ReactNode>
  getDvdAction?: (message: ChatMessage) => LooseOptional<{
    label: string
    disabled?: boolean
    onPlay: (messageId: string) => void | Promise<void>
  }>
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  getCanCreateBranch?: (message: ChatMessage) => boolean
  onCreateBranch?: (messageId: string, name: string) => void | Promise<void>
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
  sessionLineage,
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
  hideGoalToolBlocks = false,
  planUpdateIndexByToolCallId,
  latestPlanUpdateToolCallId,
  activeWorkspaceRoot,
  workspaceRoots,
  canShowFileChangeSummary = true,
  billingModel,
  getRuntimeCostContexts,
  getGoalCompletionSummary,
  renderAfterMessage,
  renderAfterToolCall,
  getDvdAction,
  onOpenBrowserLink,
  onOpenFileChange,
  onOpenWorkspacePath,
  onReviewFileChanges,
  getCanCreateBranch,
  onCreateBranch,
  activeUserActionCardIds,
  onResolveUserActionCard,
  onRewindToMessage,
  onTranslateThinkingBlock,
  canRewindToMessage,
  canChooseRewindFiles,
}: ChatTranscriptProps): ReactElement {
  markStartupTiming('chat-transcript:render')
  const renderMessageItem = useCallback(
    (message: ChatMessage) => {
      const inlineNotice = toNullable(getInlineNotice?.(message))

      return (
        <div className={itemClassName} data-chat-message={message.id}>
          <MessageBubble
            message={message}
            browserScreenshotDisplayMode={browserScreenshotDisplayMode}
            sessionId={sessionId}
            sessionLineage={sessionLineage}
            questionMessage={toNullable(getQuestionMessage?.(message))}
            isGuidedInput={!!getIsGuidedInput?.(message)}
            isStreaming={!!getIsStreaming?.(message)}
            runMarker={toNullable(getRunMarker?.(message))}
            inlineNotice={inlineNotice}
            inlineNoticeRuntimeSource={inlineNotice ? inlineNoticeRuntimeSource : null}
            showToolDetails={showToolDetails}
            hidePlanToolBlocks={hidePlanToolBlocks}
            hideGoalToolBlocks={hideGoalToolBlocks}
            planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
            latestPlanUpdateToolCallId={latestPlanUpdateToolCallId}
            activeWorkspaceRoot={activeWorkspaceRoot}
            workspaceRoots={workspaceRoots}
            canShowFileChangeSummary={canShowFileChangeSummary}
            billingModel={billingModel}
            runtimeCostContexts={getRuntimeCostContexts?.(message) ?? EmptyRuntimeCostContexts}
            goalCompletionSummary={toNullable(getGoalCompletionSummary?.(message))}
            renderAfterToolCall={renderAfterToolCall}
            getDvdAction={getDvdAction}
            onOpenBrowserLink={onOpenBrowserLink}
            onOpenFileChange={onOpenFileChange}
            onOpenWorkspacePath={onOpenWorkspacePath}
            onReviewFileChanges={onReviewFileChanges}
            onCreateBranch={optionalWhen(getCanCreateBranch?.(message), onCreateBranch)}
            activeUserActionCardIds={activeUserActionCardIds}
            onResolveUserActionCard={onResolveUserActionCard}
            onRewindToMessage={onRewindToMessage}
            onTranslateThinkingBlock={onTranslateThinkingBlock}
            canRewindToMessage={canRewindToMessage}
            canChooseRewindFiles={canChooseRewindFiles}
          />
        </div>
      )
    },
    [
      activeUserActionCardIds,
      activeWorkspaceRoot,
      billingModel,
      browserScreenshotDisplayMode,
      canRewindToMessage,
      canChooseRewindFiles,
      canShowFileChangeSummary,
      getCanCreateBranch,
      getDvdAction,
      getGoalCompletionSummary,
      getInlineNotice,
      getIsGuidedInput,
      getIsStreaming,
      getQuestionMessage,
      getRunMarker,
      getRuntimeCostContexts,
      hideGoalToolBlocks,
      hidePlanToolBlocks,
      inlineNoticeRuntimeSource,
      itemClassName,
      latestPlanUpdateToolCallId,
      onCreateBranch,
      onOpenBrowserLink,
      onOpenFileChange,
      onOpenWorkspacePath,
      onResolveUserActionCard,
      onReviewFileChanges,
      onRewindToMessage,
      onTranslateThinkingBlock,
      planUpdateIndexByToolCallId,
      renderAfterToolCall,
      sessionId,
      showToolDetails,
      workspaceRoots,
    ]
  )

  useEffect(() => {
    markStartupTiming('chat-transcript:committed')
  }, [])

  return (
    <div className={className} data-chat-transcript={sessionId}>
      {messages.map((message) => {
        const afterMessage = renderAfterMessage?.(message)

        return (
          <Fragment key={getChatTranscriptMessageKey(message)}>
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
