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

import { ChatConversationSkeleton } from '@components/chat/conversation/cards/ChatConversationSkeleton'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import type { ChatConversationState } from '@components/chat/conversation/layout/ChatConversationPane'
import { ChatLandingPane } from '@components/chat/panes/ChatLandingPane'
import { useChatConversationPaneLazyLoad } from '@/features/chat/hooks/useChatConversationPaneLazyLoad'


type ChatConversationSurfaceVariant = 'default' | 'side'

interface ChatConversationSurfaceProps {
  composer: ReactNode
  conversation: ChatConversationState
  isLanding: boolean
  landingSideLayout?: 'default' | 'center'
  showLandingWorkspaceControl?: boolean
  scrollRef: RefObject<Nullable<HTMLDivElement>>
  sessionId: string
  workspaceVersion: number
  variant?: ChatConversationSurfaceVariant
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onResolveConfirmation?: (approved: boolean, rejectionMessage?: LooseOptional<string>) => void
  onSubmitInput?: (answer: string) => void | Promise<void>
  onRewindToMessage?: (messageId: string) => Promise<void>
  onDismissStickyDockItem?: (itemId: string) => void
}

export function ChatConversationSurface({
  composer,
  conversation,
  isLanding,
  landingSideLayout = 'default',
  showLandingWorkspaceControl = true,
  scrollRef,
  sessionId,
  workspaceVersion,
  variant = 'default',
  onOpenBrowserLink,
  onOpenFileChange,
  onResolveConfirmation,
  onSubmitInput,
  onRewindToMessage,
  onDismissStickyDockItem,
}: ChatConversationSurfaceProps): ReactElement {
  const ChatConversationPaneComponent = useChatConversationPaneLazyLoad()

  if (isLanding) {
    return (
      <ChatLandingPane
        sessionId={sessionId}
        workspaceVersion={workspaceVersion}
        composer={composer}
        sideLayout={landingSideLayout}
        showWorkspaceControl={showLandingWorkspaceControl}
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
      onOpenFileChange={onOpenFileChange}
      onResolveConfirmation={onResolveConfirmation}
      onSubmitInput={onSubmitInput}
      onRewindToMessage={onRewindToMessage}
      onDismissStickyDockItem={onDismissStickyDockItem}
    />
  ) : (
    <ChatConversationSkeleton variant={variant} composer={composer as Nullable<ReactElement>} />
  )
}
