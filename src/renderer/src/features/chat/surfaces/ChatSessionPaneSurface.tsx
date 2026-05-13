/**
 * Composer + conversation column: forwards `ChatComposer` as a slot into `ChatConversationSurface`.
 *
 * Dependency tree:
 *   ChatSessionPaneSurface
 *   └─ ChatConversationSurface (see that file for lazy pane hook)
 */
import type { ReactElement, RefObject } from 'react'
import { ChatComposer, type ChatComposerControl } from '@components/chat/composer/ChatComposer'
import type { ChatConversationState } from '@components/chat/conversation/layout/ChatConversationPane'
import { ChatConversationSurface } from '@/features/chat/surfaces/ChatConversationSurface'

interface ChatSessionPaneSurfaceProps {
  composerControl: ChatComposerControl
  composerDensity?: 'default' | 'compact'
  conversation: ChatConversationState
  isLanding: boolean
  scrollRef: RefObject<HTMLDivElement | null>
  sessionId: string
  workspaceVersion: number
  variant?: 'default' | 'side'
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onResolveConfirmation?: (approved: boolean, rejectionMessage?: string | null) => void
  onSubmitInput?: (answer: string) => void | Promise<void>
  onRewindToMessage?: (messageId: string) => Promise<void>
}

export function ChatSessionPaneSurface({
  composerControl,
  composerDensity = 'default',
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
}: ChatSessionPaneSurfaceProps): ReactElement {
  const composer = <ChatComposer control={composerControl} density={composerDensity} />

  return (
    <ChatConversationSurface
      composer={composer}
      conversation={conversation}
      isLanding={isLanding}
      scrollRef={scrollRef}
      sessionId={sessionId}
      workspaceVersion={workspaceVersion}
      variant={variant}
      onOpenBrowserLink={onOpenBrowserLink}
      onResolveConfirmation={onResolveConfirmation}
      onSubmitInput={onSubmitInput}
      onRewindToMessage={onRewindToMessage}
    />
  )
}
