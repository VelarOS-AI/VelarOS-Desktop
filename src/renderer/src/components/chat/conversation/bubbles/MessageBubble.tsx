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
import { isGoalToolStateToolName } from '@utils/tool/goalToolBlock.utils'

interface MessageBubbleProps {
  browserScreenshotDisplayMode?: BrowserScreenshotDisplayMode
  message: ChatMessage
  sessionId: string
  sessionLineage?: LooseOptional<SessionLineageContext>
  workspaceContextId?: LooseOptional<string>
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
  activityLeadingElement?: LooseOptional<ReactElement>
  renderAfterToolCall?: (block: ToolCallBlockType) => Nullable<ReactNode>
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
const WorkerThreadAnchorToolPresenceByMessage = new WeakMap<ChatMessage, boolean>()
const PlanToolPresenceByMessage = new WeakMap<ChatMessage, boolean>()
const GoalToolPresenceByMessage = new WeakMap<ChatMessage, boolean>()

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

function hasWorkerThreadAnchorToolBlock(message: ChatMessage): boolean {
  const cached = WorkerThreadAnchorToolPresenceByMessage.get(message)
  if (isPresent(cached)) return cached

  for (const block of message.blocks) {
    if (block.type === 'tool-call' && block.toolName === 'dispatch_agent') {
      WorkerThreadAnchorToolPresenceByMessage.set(message, true)
      return true
    }
  }

  WorkerThreadAnchorToolPresenceByMessage.set(message, false)
  return false
}

function hasPlanToolBlock(message: ChatMessage): boolean {
  const cached = PlanToolPresenceByMessage.get(message)
  if (isPresent(cached)) return cached

  for (const block of message.blocks) {
    if (block.type === 'tool-call' && block.toolName === 'update_plan') {
      PlanToolPresenceByMessage.set(message, true)
      return true
    }
  }

  PlanToolPresenceByMessage.set(message, false)
  return false
}

function hasGoalToolBlock(message: ChatMessage): boolean {
  const cached = GoalToolPresenceByMessage.get(message)
  if (isPresent(cached)) return cached

  for (const block of message.blocks) {
    if (block.type === 'tool-call' && isGoalToolStateToolName(block.toolName)) {
      GoalToolPresenceByMessage.set(message, true)
      return true
    }
  }

  GoalToolPresenceByMessage.set(message, false)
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

function areToolVisibilityPropsEqual(
  prev: Readonly<MessageBubbleProps>,
  next: Readonly<MessageBubbleProps>
): boolean {
  const hasPlanTool = hasPlanToolBlock(prev.message) || hasPlanToolBlock(next.message)
  if (hasPlanTool && prev.hidePlanToolBlocks !== next.hidePlanToolBlocks) return false

  const hasGoalTool = hasGoalToolBlock(prev.message) || hasGoalToolBlock(next.message)
  return !(hasGoalTool && prev.hideGoalToolBlocks !== next.hideGoalToolBlocks)
}

function arePlanToolRenderPropsEqual(
  prev: Readonly<MessageBubbleProps>,
  next: Readonly<MessageBubbleProps>
): boolean {
  if (!hasPlanToolBlock(prev.message) && !hasPlanToolBlock(next.message)) return true

  if (prev.latestPlanUpdateToolCallId !== next.latestPlanUpdateToolCallId) return false

  for (const block of prev.message.blocks) {
    if (block.type !== 'tool-call') continue

    if (
      prev.planUpdateIndexByToolCallId?.get(block.toolCallId) !==
      next.planUpdateIndexByToolCallId?.get(block.toolCallId)
    )
      return false
  }

  return true
}

function areToolSlotRenderPropsEqual(
  prev: Readonly<MessageBubbleProps>,
  next: Readonly<MessageBubbleProps>
): boolean {
  if (
    !hasWorkerThreadAnchorToolBlock(prev.message) &&
    !hasWorkerThreadAnchorToolBlock(next.message)
  )
    return true

  return prev.renderAfterToolCall === next.renderAfterToolCall
}

function MessageBubbleInner(props: MessageBubbleProps): Nullable<ReactElement> {
  return props.message.role === 'user' ? (
    <UserMessageBubble
      message={props.message}
      isGuidedInput={props.isGuidedInput}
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
      workspaceContextId={props.workspaceContextId}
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
      activityLeadingElement={props.activityLeadingElement}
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
    prev.workspaceContextId === next.workspaceContextId &&
    prev.questionMessage === next.questionMessage &&
    prev.isGuidedInput === next.isGuidedInput &&
    prev.isStreaming === next.isStreaming &&
    prev.inlineNoticeRuntimeSource === next.inlineNoticeRuntimeSource &&
    prev.showToolDetails === next.showToolDetails &&
    areToolVisibilityPropsEqual(prev, next) &&
    arePlanToolRenderPropsEqual(prev, next) &&
    prev.activeWorkspaceRoot === next.activeWorkspaceRoot &&
    prev.workspaceRoots === next.workspaceRoots &&
    prev.canShowFileChangeSummary === next.canShowFileChangeSummary &&
    prev.billingModel?.provider === next.billingModel?.provider &&
    prev.billingModel?.model === next.billingModel?.model &&
    prev.runtimeCostContexts === next.runtimeCostContexts &&
    prev.goalCompletionSummary === next.goalCompletionSummary &&
    prev.activityLeadingElement === next.activityLeadingElement &&
    areToolSlotRenderPropsEqual(prev, next) &&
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
