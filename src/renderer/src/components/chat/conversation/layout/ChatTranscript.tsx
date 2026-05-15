import type { ReactElement } from 'react'

import { List } from '@velaros/ui-foundation'

import type { ChatMessage, ChatProviderId, WorkspaceRootEntry } from '@shared/types'
import { MessageBubble } from '@components/chat/conversation/bubbles/MessageBubble'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import type {
  ChatMessageRunMarker,
  ChatTurnContextSnapshot,
} from '@hooks/chat'
import type { ChatInlineNoticeMeta } from '@utils/chat/chatStatus.utils'

interface ChatTranscriptProps {
  messages: ChatMessage[]
  sessionId: string
  className?: string
  itemClassName?: string
  getQuestionMessage?: (message: ChatMessage) => ChatMessage | null
  getIsGuidedInput?: (message: ChatMessage) => boolean
  getIsStreaming?: (message: ChatMessage) => boolean
  getRunMarker?: (message: ChatMessage) => ChatMessageRunMarker | null
  getInlineNotice?: (message: ChatMessage) => ChatInlineNoticeMeta | null
  showToolDetails?: boolean
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
  latestPlanUpdateToolCallId?: string | null
  activeWorkspaceRoot?: string | null
  workspaceRoots?: WorkspaceRootEntry[]
  billingModel?: {
    provider: ChatProviderId
    model: string
  } | null
  getRuntimeCostContexts?: (message: ChatMessage) => ChatTurnContextSnapshot[]
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onRewindToMessage?: (messageId: string) => Promise<void>
  canRewindToMessage?: boolean
}

function ChatTranscript({
  messages,
  sessionId,
  className,
  itemClassName,
  getQuestionMessage,
  getIsGuidedInput,
  getIsStreaming,
  getRunMarker,
  getInlineNotice,
  showToolDetails = true,
  planUpdateIndexByToolCallId,
  latestPlanUpdateToolCallId,
  activeWorkspaceRoot,
  workspaceRoots,
  billingModel,
  getRuntimeCostContexts,
  onOpenBrowserLink,
  onOpenFileChange,
  onRewindToMessage,
  canRewindToMessage,
}: ChatTranscriptProps): ReactElement {
  return (
    <List
      items={messages}
      className={className}
      keyExtractor={(message) => message.id}
      renderItem={(message) => (
        <div className={itemClassName}>
          <MessageBubble
            message={message}
            sessionId={sessionId}
            questionMessage={getQuestionMessage?.(message) ?? null}
            isGuidedInput={getIsGuidedInput?.(message) ?? false}
            isStreaming={getIsStreaming?.(message) ?? false}
            runMarker={getRunMarker?.(message) ?? null}
            inlineNotice={getInlineNotice?.(message) ?? null}
            showToolDetails={showToolDetails}
            planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
            latestPlanUpdateToolCallId={latestPlanUpdateToolCallId}
            activeWorkspaceRoot={activeWorkspaceRoot}
            workspaceRoots={workspaceRoots}
            billingModel={billingModel}
            runtimeCostContexts={getRuntimeCostContexts?.(message) ?? []}
            onOpenBrowserLink={onOpenBrowserLink}
            onOpenFileChange={onOpenFileChange}
            onRewindToMessage={onRewindToMessage}
            canRewindToMessage={canRewindToMessage}
          />
        </div>
      )}
    />
  )
}

export { ChatTranscript }
