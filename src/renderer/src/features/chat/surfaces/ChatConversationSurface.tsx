/**
 * Conversation column: landing vs lazy-loaded ChatConversationPane + skeleton fallback.
 *
 * Dependency tree:
 *   ChatConversationSurface
 *   ├─ useChatConversationPaneLazyLoad (when !isLanding)
 *   ├─ ChatLandingPane | ChatConversationPane
 *   └─ ChatConversationSkeleton
 */
import { type ComponentProps, type ReactElement, type ReactNode, type RefObject } from 'react'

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
  streamSlot?: ReactNode
  workspaceVersion: number
  variant?: ChatConversationSurfaceVariant
  workspaceControl?: ComponentProps<typeof ChatLandingPane>['workspaceControl']
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  onResolveConfirmation?: (
    approved: boolean,
    rejectionMessage?: LooseOptional<string>,
    options?: { confirmationCardId?: LooseOptional<string> }
  ) => void
  onSubmitInput?: (answer: string) => void | Promise<void>
  onRewindToMessage?: (messageId: string) => Promise<void>
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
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
  streamSlot,
  workspaceVersion,
  variant = 'default',
  workspaceControl,
  onOpenBrowserLink,
  onOpenFileChange,
  onReviewFileChanges,
  onResolveConfirmation,
  onSubmitInput,
  onRewindToMessage,
  onTranslateThinkingBlock,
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
        workspaceControl={workspaceControl}
      />
    )
  }

  return ChatConversationPaneComponent ? (
    <ChatConversationPaneComponent
      conversation={conversation}
      composer={composer}
      scrollRef={scrollRef}
      streamSlot={streamSlot}
      variant={variant}
      onOpenBrowserLink={onOpenBrowserLink}
      onOpenFileChange={onOpenFileChange}
      onReviewFileChanges={onReviewFileChanges}
      onResolveConfirmation={onResolveConfirmation}
      onSubmitInput={onSubmitInput}
      onRewindToMessage={onRewindToMessage}
      onTranslateThinkingBlock={onTranslateThinkingBlock}
      onDismissStickyDockItem={onDismissStickyDockItem}
    />
  ) : (
    <ChatConversationSkeleton variant={variant} composer={composer as Nullable<ReactElement>} />
  )
}
