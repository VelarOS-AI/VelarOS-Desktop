import { Suspense, lazy, type ReactElement, type ReactNode, type RefObject } from 'react'
import type { ChatConversationState } from '@/components/chat/conversation/ChatConversationPane'
import { ChatConversationSkeleton } from '@/components/chat/conversation/ChatConversationSkeleton'
import { ChatLandingPane } from '@/components/chat/panes/ChatLandingPane'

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

const LazyChatConversationPane = lazy(async () => {
  const module = await import('@/components/chat/conversation/ChatConversationPane')

  return { default: module.ChatConversationPane }
})

function ChatConversationFallback({
  variant = 'default',
}: {
  variant?: ChatConversationSurfaceVariant
}): ReactElement {
  return <ChatConversationSkeleton variant={variant} />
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

  return (
    <Suspense fallback={<ChatConversationFallback variant={variant} />}>
      <LazyChatConversationPane
        conversation={conversation}
        composer={composer}
        scrollRef={scrollRef}
        variant={variant}
        onOpenBrowserLink={onOpenBrowserLink}
        onResolveConfirmation={onResolveConfirmation}
        onSubmitInput={onSubmitInput}
        onRewindToMessage={onRewindToMessage}
      />
    </Suspense>
  )
}
