import { memo, type ReactElement } from 'react'

import type {
  ChatMessage,
  ChatProviderId,
  UserActionCardResult,
  WorkspaceRootEntry,
} from '@shared/types'
import { AssistantMessageBubble } from '@components/chat/conversation/bubbles/AssistantMessageBubble'
import { UserMessageBubble } from '@components/chat/conversation/bubbles/UserMessageBubble'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import {
  areInlineNoticesEqual,
  areRunMarkersEqual,
  type GoalCompletionActivitySummary,
} from '@components/chat/conversation/models/messageBubbleRenderModel'
import type { BrowserScreenshotDisplayMode } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import type { ChatMessageRunMarker, ChatTurnContextSnapshot } from '@hooks/chat'
import type { ChatInlineNoticeMeta } from '@utils/chat/chatStatus.utils'

interface MessageBubbleProps {
  browserScreenshotDisplayMode?: BrowserScreenshotDisplayMode
  message: ChatMessage
  sessionId: string
  questionMessage?: LooseOptional<ChatMessage>
  isGuidedInput?: boolean
  isStreaming?: boolean
  runMarker?: LooseOptional<ChatMessageRunMarker>
  inlineNotice?: LooseOptional<ChatInlineNoticeMeta>
  showToolDetails?: boolean
  hidePlanToolBlocks?: boolean
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
  latestPlanUpdateToolCallId?: LooseOptional<string>
  activeWorkspaceRoot?: LooseOptional<string>
  workspaceRoots?: WorkspaceRootEntry[]
  billingModel?: LooseOptional<{
    provider: ChatProviderId
    model: string
  }>
  runtimeCostContexts?: ChatTurnContextSnapshot[]
  goalCompletionSummary?: LooseOptional<GoalCompletionActivitySummary>
  getDvdAction?: (message: ChatMessage) => LooseOptional<{
    label: string
    disabled?: boolean
    onPlay: (messageId: string) => void | Promise<void>
  }>
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  onCreateBranch?: (messageId: string, name: string) => void | Promise<void>
  activeUserActionCardIds?: readonly string[]
  onResolveUserActionCard?: (request: UserActionCardResult) => void | Promise<void>
  onRewindToMessage?: (messageId: string) => Promise<void>
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  canRewindToMessage?: boolean
}

function MessageBubbleInner(props: MessageBubbleProps): Nullable<ReactElement> {
  return props.message.role === 'user' ? (
    <UserMessageBubble
      message={props.message}
      isGuidedInput={props.isGuidedInput}
      dvdAction={props.getDvdAction?.(props.message)}
      onRewindToMessage={props.onRewindToMessage}
      canRewindToMessage={props.canRewindToMessage}
    />
  ) : (
    <AssistantMessageBubble
      message={props.message}
      browserScreenshotDisplayMode={props.browserScreenshotDisplayMode}
      sessionId={props.sessionId}
      questionMessage={props.questionMessage}
      isStreaming={props.isStreaming}
      runMarker={props.runMarker}
      inlineNotice={props.inlineNotice}
      showToolDetails={props.showToolDetails}
      hidePlanToolBlocks={props.hidePlanToolBlocks}
      planUpdateIndexByToolCallId={props.planUpdateIndexByToolCallId}
      latestPlanUpdateToolCallId={props.latestPlanUpdateToolCallId}
      activeWorkspaceRoot={props.activeWorkspaceRoot}
      workspaceRoots={props.workspaceRoots}
      billingModel={props.billingModel}
      runtimeCostContexts={props.runtimeCostContexts}
      goalCompletionSummary={props.goalCompletionSummary}
      onOpenBrowserLink={props.onOpenBrowserLink}
      onOpenFileChange={props.onOpenFileChange}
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
    prev.showToolDetails === next.showToolDetails &&
    prev.hidePlanToolBlocks === next.hidePlanToolBlocks &&
    prev.planUpdateIndexByToolCallId === next.planUpdateIndexByToolCallId &&
    prev.latestPlanUpdateToolCallId === next.latestPlanUpdateToolCallId &&
    prev.activeWorkspaceRoot === next.activeWorkspaceRoot &&
    prev.workspaceRoots === next.workspaceRoots &&
    prev.billingModel?.provider === next.billingModel?.provider &&
    prev.billingModel?.model === next.billingModel?.model &&
    prev.runtimeCostContexts === next.runtimeCostContexts &&
    prev.goalCompletionSummary === next.goalCompletionSummary &&
    prev.getDvdAction === next.getDvdAction &&
    prev.onOpenBrowserLink === next.onOpenBrowserLink &&
    prev.onOpenFileChange === next.onOpenFileChange &&
    prev.onReviewFileChanges === next.onReviewFileChanges &&
    prev.onCreateBranch === next.onCreateBranch &&
    prev.activeUserActionCardIds === next.activeUserActionCardIds &&
    prev.onResolveUserActionCard === next.onResolveUserActionCard &&
    prev.onRewindToMessage === next.onRewindToMessage &&
    prev.onTranslateThinkingBlock === next.onTranslateThinkingBlock &&
    prev.canRewindToMessage === next.canRewindToMessage &&
    areRunMarkersEqual(prev.runMarker, next.runMarker) &&
    areInlineNoticesEqual(prev.inlineNotice, next.inlineNotice)
  )
}

export const MessageBubble = memo(MessageBubbleInner, areMessageBubblePropsEqual)

MessageBubble.displayName = 'MessageBubble'
