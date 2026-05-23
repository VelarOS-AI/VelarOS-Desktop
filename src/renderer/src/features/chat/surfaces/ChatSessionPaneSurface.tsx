/**
 * 会话面板表面负责把输入区作为插槽传入对话列。
 *
 * 依赖关系：
 *   ChatSessionPaneSurface
 *   └─ ChatConversationSurface（懒加载面板钩子见对应文件）
 */
import type { ReactElement, ReactNode, RefObject } from 'react'

import type { CascadingMenuSubmenuLayout } from '@velaros/ui-foundation'

import { ChatComposer, type ChatComposerControl } from '@components/chat/composer/ChatComposer'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import type { ChatConversationState } from '@components/chat/conversation/layout/ChatConversationPane'
import { ChatConversationSurface } from '@/features/chat/surfaces/ChatConversationSurface'

interface ChatSessionPaneSurfaceProps {
  composerControl: ChatComposerControl
  composerDensity?: 'default' | 'compact'
  /**
   * 覆盖加号菜单布局；未传时紧凑密度或侧栏为 inline。窄条与 `dialog` 内在 `ChatInput` 内与模型菜单一并自动 inline。
   */
  composerAddMenuSubmenuLayout?: CascadingMenuSubmenuLayout
  conversation: ChatConversationState
  isLanding: boolean
  landingSideLayout?: 'default' | 'center'
  showLandingWorkspaceControl?: boolean
  scrollRef: RefObject<Nullable<HTMLDivElement>>
  sessionId: string
  streamSlot?: ReactNode
  workspaceVersion: number
  variant?: 'default' | 'side'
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
    />
  )
}
