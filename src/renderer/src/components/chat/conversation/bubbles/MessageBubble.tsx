import { memo, type ReactElement } from 'react'

import type { ChatMessage, ChatProviderId, WorkspaceRootEntry } from '@shared/types'
import { AssistantMessageBubble } from '@components/chat/conversation/bubbles/AssistantMessageBubble'
import { UserMessageBubble } from '@components/chat/conversation/bubbles/UserMessageBubble'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import {
  areInlineNoticesEqual,
  areRunMarkersEqual,
} from '@components/chat/conversation/models/messageBubbleRenderModel'
import type { ChatMessageRunMarker, ChatTurnContextSnapshot } from '@hooks/chat'
import type { ChatInlineNoticeMeta } from '@utils/chat/chatStatus.utils'

interface MessageBubbleProps {
  message: ChatMessage
  sessionId: string
  questionMessage?: ChatMessage | null
  isGuidedInput?: boolean
  isStreaming?: boolean
  runMarker?: ChatMessageRunMarker | null
  inlineNotice?: ChatInlineNoticeMeta | null
  showToolDetails?: boolean
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
  latestPlanUpdateToolCallId?: string | null
  activeWorkspaceRoot?: string | null
  workspaceRoots?: WorkspaceRootEntry[]
  billingModel?: {
    provider: ChatProviderId
    model: string
  } | null
  runtimeCostContexts?: ChatTurnContextSnapshot[]
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onRewindToMessage?: (messageId: string) => Promise<void>
  canRewindToMessage?: boolean
}

function MessageBubbleInner(props: MessageBubbleProps): ReactElement | null {
  if (props.message.role === 'user') {
    return (
      <UserMessageBubble
        message={props.message}
        isGuidedInput={props.isGuidedInput}
        onRewindToMessage={props.onRewindToMessage}
        canRewindToMessage={props.canRewindToMessage}
      />
    )
  }

  return (
    <AssistantMessageBubble
      message={props.message}
      sessionId={props.sessionId}
      questionMessage={props.questionMessage}
      isStreaming={props.isStreaming}
      runMarker={props.runMarker}
      inlineNotice={props.inlineNotice}
      showToolDetails={props.showToolDetails}
      planUpdateIndexByToolCallId={props.planUpdateIndexByToolCallId}
      latestPlanUpdateToolCallId={props.latestPlanUpdateToolCallId}
      activeWorkspaceRoot={props.activeWorkspaceRoot}
      workspaceRoots={props.workspaceRoots}
      billingModel={props.billingModel}
      runtimeCostContexts={props.runtimeCostContexts}
      onOpenBrowserLink={props.onOpenBrowserLink}
      onOpenFileChange={props.onOpenFileChange}
    />
  )
}

function areMessageBubblePropsEqual(
  prev: Readonly<MessageBubbleProps>,
  next: Readonly<MessageBubbleProps>
): boolean {
  return (
    prev.message === next.message &&
    prev.sessionId === next.sessionId &&
    prev.questionMessage === next.questionMessage &&
    prev.isGuidedInput === next.isGuidedInput &&
    prev.isStreaming === next.isStreaming &&
    prev.showToolDetails === next.showToolDetails &&
    prev.planUpdateIndexByToolCallId === next.planUpdateIndexByToolCallId &&
    prev.latestPlanUpdateToolCallId === next.latestPlanUpdateToolCallId &&
    prev.activeWorkspaceRoot === next.activeWorkspaceRoot &&
    prev.workspaceRoots === next.workspaceRoots &&
    prev.billingModel?.provider === next.billingModel?.provider &&
    prev.billingModel?.model === next.billingModel?.model &&
    prev.runtimeCostContexts === next.runtimeCostContexts &&
    prev.onOpenBrowserLink === next.onOpenBrowserLink &&
    prev.onOpenFileChange === next.onOpenFileChange &&
    prev.onRewindToMessage === next.onRewindToMessage &&
    prev.canRewindToMessage === next.canRewindToMessage &&
    areRunMarkersEqual(prev.runMarker, next.runMarker) &&
    areInlineNoticesEqual(prev.inlineNotice, next.inlineNotice)
  )
}

export const MessageBubble = memo(MessageBubbleInner, areMessageBubblePropsEqual)

MessageBubble.displayName = 'MessageBubble'
