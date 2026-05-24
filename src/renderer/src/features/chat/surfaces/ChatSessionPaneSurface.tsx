/**
 * 会话面板表面负责把输入区作为插槽传入对话列。
 *
 * 依赖关系：
 *   ChatSessionPaneSurface
 *   └─ ChatConversationSurface（懒加载面板钩子见对应文件）
 */
import type { ReactElement, ReactNode, RefObject } from 'react'

import { ChatComposer, type ChatComposerControl } from '@components/chat/composer/ChatComposer'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import type {
  ChatConversationPaneProps,
  ChatConversationState,
} from '@components/chat/conversation/layout/ChatConversationPane'
import type { UserActionCard, UserActionCardResult } from '@shared/types'
import { ChatConversationSurface } from '@/features/chat/surfaces/ChatConversationSurface'

interface ChatSessionPaneSurfaceProps {
  composerControl: ChatComposerControl
  composerDensity?: 'default' | 'compact'
  conversation: ChatConversationState
  isLanding: boolean
  landingSideLayout?: 'default' | 'center'
  preflightUserActionCard?: LooseOptional<UserActionCard>
  showLandingWorkspaceControl?: boolean
  scrollRef: RefObject<Nullable<HTMLDivElement>>
  sessionId: string
  streamSlot?: ReactNode
  workspaceVersion: number
  variant?: 'default' | 'side'
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  onResolveConfirmation?: ChatConversationPaneProps['onResolveConfirmation']
  onSubmitInput?: (answer: string) => void | Promise<void>
  onRewindToMessage?: (messageId: string) => Promise<void>
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  onDismissStickyDockItem?: (itemId: string) => void
  onResolvePreflightUserActionCard?: (result: UserActionCardResult) => void
}

export function ChatSessionPaneSurface({
  composerControl,
  composerDensity = 'default',
  conversation,
  isLanding,
  landingSideLayout = 'default',
  preflightUserActionCard,
  showLandingWorkspaceControl = true,
  scrollRef,
  sessionId,
  streamSlot,
  workspaceVersion,
  variant = 'default',
  onOpenBrowserLink,
  onOpenFileChange,
  onReviewFileChanges,
  onResolveConfirmation,
  onSubmitInput,
  onRewindToMessage,
  onTranslateThinkingBlock,
  onDismissStickyDockItem,
  onResolvePreflightUserActionCard,
}: ChatSessionPaneSurfaceProps): ReactElement {
  const composer = <ChatComposer control={composerControl} density={composerDensity} />

  return (
    <ChatConversationSurface
      composer={composer}
      conversation={conversation}
      isLanding={isLanding}
      landingSideLayout={landingSideLayout}
      preflightUserActionCard={preflightUserActionCard}
      showLandingWorkspaceControl={showLandingWorkspaceControl}
      scrollRef={scrollRef}
      sessionId={sessionId}
      streamSlot={streamSlot}
      workspaceVersion={workspaceVersion}
      variant={variant}
      onOpenBrowserLink={onOpenBrowserLink}
      onOpenFileChange={onOpenFileChange}
      onReviewFileChanges={onReviewFileChanges}
      onResolveConfirmation={onResolveConfirmation}
      onSubmitInput={onSubmitInput}
      onRewindToMessage={onRewindToMessage}
      onTranslateThinkingBlock={onTranslateThinkingBlock}
      onDismissStickyDockItem={onDismissStickyDockItem}
      onResolvePreflightUserActionCard={onResolvePreflightUserActionCard}
    />
  )
}
