/**
 * Conversation column: landing vs lazy-loaded ChatConversationPane + skeleton fallback.
 *
 * Dependency tree:
 *   ChatConversationSurface
 *   ├─ useChatConversationPaneLazyLoad (when !isLanding)
 *   ├─ ChatLandingPane | ChatConversationPane
 *   └─ ChatConversationSkeleton
 */
import { type ReactElement, type ReactNode, type RefObject } from 'react'
import type { ChatConversationState } from '@components/chat/conversation/layout/ChatConversationPane'
import { ChatConversationSkeleton } from '@components/chat/conversation/cards/ChatConversationSkeleton'
import { ChatLandingPane } from '@components/chat/panes/ChatLandingPane'
import chatWindowStyles from '@/styles/components/chat/ChatWindow.module.css'
import { useChatConversationPaneLazyLoad } from '@/features/chat/hooks/useChatConversationPaneLazyLoad'
import { StyleUtils } from '@utils/style/style.utils'

type ChatConversationSurfaceVariant = 'default' | 'side'

interface ChatConversationSurfaceProps {
  composer: ReactNode
  conversation: ChatConversationState
  isLanding: boolean
  scrollRef: RefObject<HTMLDivElement | null>
  sessionId: string
  workspaceVersion: number
  variant?: ChatConversationSurfaceVariant
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onResolveConfirmation?: (approved: boolean, rejectionMessage?: string | null) => void
  onSubmitInput?: (answer: string) => void | Promise<void>
  onRewindToMessage?: (messageId: string) => Promise<void>
}

export function ChatConversationSurface({
  composer,
  conversation,
  isLanding,
  scrollRef,
  sessionId,
  workspaceVersion,
  variant = 'default',
  onOpenBrowserLink,
  onResolveConfirmation,
  onSubmitInput,
  onRewindToMessage,
}: ChatConversationSurfaceProps): ReactElement {
  const ChatConversationPaneComponent = useChatConversationPaneLazyLoad()

  if (isLanding) {
    return (
      <ChatLandingPane
        sessionId={sessionId}
        workspaceVersion={workspaceVersion}
        composer={composer}
        variant={variant}
      />
    )
  }

  return ChatConversationPaneComponent ? (
    <ChatConversationPaneComponent
      conversation={conversation}
      composer={composer}
      scrollRef={scrollRef}
      variant={variant}
      onOpenBrowserLink={onOpenBrowserLink}
      onResolveConfirmation={onResolveConfirmation}
      onSubmitInput={onSubmitInput}
      onRewindToMessage={onRewindToMessage}
    />
  ) : (
    <ChatConversationSkeleton
      variant={variant}
      composer={composer as ReactElement | null}
    />
  )
}
