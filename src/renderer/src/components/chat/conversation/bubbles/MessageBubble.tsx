import { memo, type ReactElement, type ReactNode } from 'react'

import type {
  ChatMessage,
  ChatProviderId,
  SessionLineageContext,
  ToolCallBlock as ToolCallBlockType,
  UserActionCardResult,
  WorkspaceRootEntry,
} from '@velaros/core/types'

import { AssistantMessageBubble } from '@components/chat/conversation/bubbles/AssistantMessageBubble'
import { UserMessageBubble } from '@components/chat/conversation/bubbles/UserMessageBubble'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import {
  areInlineNoticesEqual,
  areRunMarkersEqual,
  type GoalCompletionActivitySummary,
} from '@components/chat/conversation/models/messageBubbleRenderModel'
import type { BrowserScreenshotDisplayMode } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import type {
  ChatMessageRunMarker,
  ChatTurnContextSnapshot,
} from '@hooks/chat/runtime/models/chatTypes'
import type {
  ChatInlineNoticeMeta,
  ChatInlineNoticeRuntimeSource,
} from '@utils/chat/chatStatus.utils'

interface MessageBubbleProps {
  browserScreenshotDisplayMode?: BrowserScreenshotDisplayMode
  message: ChatMessage
  sessionId: string
  sessionLineage?: LooseOptional<SessionLineageContext>
  questionMessage?: LooseOptional<ChatMessage>
  isGuidedInput?: boolean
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

const UserActionCardPresenceByMessage = new WeakMap<ChatMessage, boolean>()

function hasUserActionCardBlock(message: ChatMessage): boolean {
  const cached = UserActionCardPresenceByMessage.get(message)
  if (isPresent(cached)) return cached

  for (const block of message.blocks) {
    if (block.type === 'user-action-card') {
      UserActionCardPresenceByMessage.set(message, true)
      return true
    }
  }

  UserActionCardPresenceByMessage.set(message, false)
  return false
}

function areUserActionCardRenderPropsEqual(
  prev: Readonly<MessageBubbleProps>,
  next: Readonly<MessageBubbleProps>
): boolean {
  if (!hasUserActionCardBlock(prev.message) && !hasUserActionCardBlock(next.message)) return true

  return (
    prev.activeUserActionCardIds === next.activeUserActionCardIds &&
    prev.onResolveUserActionCard === next.onResolveUserActionCard
  )
}

function MessageBubbleInner(props: MessageBubbleProps): Nullable<ReactElement> {
  return props.message.role === 'user' ? (
    <UserMessageBubble
      message={props.message}
      isGuidedInput={props.isGuidedInput}
      dvdAction={props.getDvdAction?.(props.message)}
      onRewindToMessage={props.onRewindToMessage}
      canRewindToMessage={props.canRewindToMessage}
      canChooseRewindFiles={props.canChooseRewindFiles}
    />
  ) : (
    <AssistantMessageBubble
      message={props.message}
      browserScreenshotDisplayMode={props.browserScreenshotDisplayMode}
      sessionId={props.sessionId}
      sessionLineage={props.sessionLineage}
      questionMessage={props.questionMessage}
      isStreaming={props.isStreaming}
      runMarker={props.runMarker}
      inlineNotice={props.inlineNotice}
      inlineNoticeRuntimeSource={props.inlineNoticeRuntimeSource}
      showToolDetails={props.showToolDetails}
      hidePlanToolBlocks={props.hidePlanToolBlocks}
      hideGoalToolBlocks={props.hideGoalToolBlocks}
      planUpdateIndexByToolCallId={props.planUpdateIndexByToolCallId}
      latestPlanUpdateToolCallId={props.latestPlanUpdateToolCallId}
      activeWorkspaceRoot={props.activeWorkspaceRoot}
      workspaceRoots={props.workspaceRoots}
      canShowFileChangeSummary={props.canShowFileChangeSummary}
      billingModel={props.billingModel}
      runtimeCostContexts={props.runtimeCostContexts}
      goalCompletionSummary={props.goalCompletionSummary}
      renderAfterToolCall={props.renderAfterToolCall}
      onOpenBrowserLink={props.onOpenBrowserLink}
      onOpenFileChange={props.onOpenFileChange}
      onOpenWorkspacePath={props.onOpenWorkspacePath}
      onReviewFileChanges={props.onReviewFileChanges}
      onCreateBranch={
        props.onCreateBranch ? (name) => props.onCreateBranch?.(props.message.id, name) : undefined
      }
      activeUserActionCardIds={props.activeUserActionCardIds}
      onResolveUserActionCard={props.onResolveUserActionCard}
      onTranslateThinkingBlock={props.onTranslateThinkingBlock}
    />
  )
}

function areMessageBubblePropsEqual(
  prev: Readonly<MessageBubbleProps>,
  next: Readonly<MessageBubbleProps>
): boolean {
  return (
    prev.message === next.message &&
    prev.browserScreenshotDisplayMode === next.browserScreenshotDisplayMode &&
    prev.sessionId === next.sessionId &&
    prev.questionMessage === next.questionMessage &&
    prev.isGuidedInput === next.isGuidedInput &&
    prev.isStreaming === next.isStreaming &&
    prev.inlineNoticeRuntimeSource === next.inlineNoticeRuntimeSource &&
    prev.showToolDetails === next.showToolDetails &&
    prev.hidePlanToolBlocks === next.hidePlanToolBlocks &&
    prev.hideGoalToolBlocks === next.hideGoalToolBlocks &&
    prev.planUpdateIndexByToolCallId === next.planUpdateIndexByToolCallId &&
    prev.latestPlanUpdateToolCallId === next.latestPlanUpdateToolCallId &&
    prev.activeWorkspaceRoot === next.activeWorkspaceRoot &&
    prev.workspaceRoots === next.workspaceRoots &&
    prev.canShowFileChangeSummary === next.canShowFileChangeSummary &&
    prev.billingModel?.provider === next.billingModel?.provider &&
    prev.billingModel?.model === next.billingModel?.model &&
    prev.runtimeCostContexts === next.runtimeCostContexts &&
    prev.goalCompletionSummary === next.goalCompletionSummary &&
    prev.renderAfterToolCall === next.renderAfterToolCall &&
    prev.getDvdAction === next.getDvdAction &&
    prev.onOpenBrowserLink === next.onOpenBrowserLink &&
    prev.onOpenFileChange === next.onOpenFileChange &&
    prev.onOpenWorkspacePath === next.onOpenWorkspacePath &&
    prev.onReviewFileChanges === next.onReviewFileChanges &&
    prev.onCreateBranch === next.onCreateBranch &&
    prev.onRewindToMessage === next.onRewindToMessage &&
    prev.onTranslateThinkingBlock === next.onTranslateThinkingBlock &&
    prev.canRewindToMessage === next.canRewindToMessage &&
    prev.canChooseRewindFiles === next.canChooseRewindFiles &&
    areUserActionCardRenderPropsEqual(prev, next) &&
    areRunMarkersEqual(prev.runMarker, next.runMarker) &&
    areInlineNoticesEqual(prev.inlineNotice, next.inlineNotice)
  )
}

export const MessageBubble = memo(MessageBubbleInner, areMessageBubblePropsEqual)

MessageBubble.displayName = 'MessageBubble'
