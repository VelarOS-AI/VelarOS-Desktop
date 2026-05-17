/**
 * Composer + conversation column: forwards `ChatComposer` as a slot into `ChatConversationSurface`.
 *
 * Dependency tree:
 *   ChatSessionPaneSurface
 *   └─ ChatConversationSurface (see that file for lazy pane hook)
 */
import type { ReactElement, RefObject } from 'react'

import type { CascadingMenuSubmenuLayout } from '@velaros/ui-foundation'

import { ChatComposer, type ChatComposerControl } from '@components/chat/composer/ChatComposer'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import type { ChatConversationState } from '@components/chat/conversation/layout/ChatConversationPane'
import { ChatConversationSurface } from '@/features/chat/surfaces/ChatConversationSurface'

interface ChatSessionPaneSurfaceProps {
  composerControl: ChatComposerControl
  composerDensity?: 'default' | 'compact'
  /**
   * Overrides automatic + menu layout. When omitted: `inline` in compact density or `variant="side"` (narrow columns / browser side chat).
   */
  composerAddMenuSubmenuLayout?: CascadingMenuSubmenuLayout
  conversation: ChatConversationState
  isLanding: boolean
  landingSideLayout?: 'default' | 'center'
  showLandingWorkspaceControl?: boolean
  scrollRef: RefObject<HTMLDivElement | null>
  sessionId: string
  workspaceVersion: number
  variant?: 'default' | 'side'
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onResolveConfirmation?: (approved: boolean, rejectionMessage?: string | null) => void
  onSubmitInput?: (answer: string) => void | Promise<void>
  onRewindToMessage?: (messageId: string) => Promise<void>
}

export function ChatSessionPaneSurface({
  composerControl,
  composerDensity = 'default',
  composerAddMenuSubmenuLayout,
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
}: ChatSessionPaneSurfaceProps): ReactElement {
  const addMenuSubmenuLayout =
    composerAddMenuSubmenuLayout ??
    (composerDensity === 'compact' || variant === 'side' ? 'inline' : 'flyout')

  const composer = (
    <ChatComposer
      control={composerControl}
      density={composerDensity}
      addMenuSubmenuLayout={addMenuSubmenuLayout}
    />
  )

  return (
    <ChatConversationSurface
      composer={composer}
      conversation={conversation}
      isLanding={isLanding}
      landingSideLayout={landingSideLayout}
      showLandingWorkspaceControl={showLandingWorkspaceControl}
      scrollRef={scrollRef}
      sessionId={sessionId}
      workspaceVersion={workspaceVersion}
      variant={variant}
      onOpenBrowserLink={onOpenBrowserLink}
      onOpenFileChange={onOpenFileChange}
      onResolveConfirmation={onResolveConfirmation}
      onSubmitInput={onSubmitInput}
      onRewindToMessage={onRewindToMessage}
    />
  )
}
