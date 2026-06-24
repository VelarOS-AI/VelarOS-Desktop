/**
 * 会话列：落地页、懒加载会话面板和骨架兜底。
 *
 * 依赖树：
 *   ChatConversationSurface
 *   ├─ `useChatConversationPaneLazyLoad`（会话 UI 需立即展示时）
 *   ├─ `scheduleChatConversationPanePreload`（落地页首帧绘制后）
 *   ├─ ChatLandingPane | ChatConversationPane
 *   └─ ChatConversationSkeleton
 */
import {
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useEffect,
} from 'react'

import type { UserActionCard, UserActionCardResult } from '@velaros/core/types'

import { ChatConversationSkeleton } from '@components/chat/conversation/cards/ChatConversationSkeleton'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import type {
  ChatConversationPaneProps,
  ChatConversationState,
} from '@components/chat/conversation/layout/ChatConversationPane'
import type { BrowserScreenshotDisplayMode } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import { ChatLandingPane } from '@components/chat/panes/ChatLandingPane'
import {
  shouldMountChatConversationPaneLoader,
  shouldScheduleChatConversationPanePreload,
} from '@utils/chat/chatConversationPaneLazyLoad.utils'
import {
  scheduleChatConversationPanePreload,
  useChatConversationPaneLazyLoad,
} from '@/features/chat/hooks/useChatConversationPaneLazyLoad'

type ChatConversationSurfaceVariant = 'default' | 'side'

interface ChatConversationSurfaceProps {
  browserScreenshotDisplayMode?: BrowserScreenshotDisplayMode
  composer: ReactNode
  conversation: ChatConversationState
  conversationRefreshKey?: string | number
  isLanding: boolean
  landingSideLayout?: 'default' | 'center' | 'centerDock'
  preflightUserActionCard?: LooseOptional<UserActionCard>
  showLandingWorkspaceControl?: boolean
  scrollRef: RefObject<Nullable<HTMLDivElement>>
  sessionId: string
  streamSlot?: ReactNode
  workspaceVersion: number
  variant?: ChatConversationSurfaceVariant
  workspaceControl?: ComponentProps<typeof ChatLandingPane>['workspaceControl']
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  selectedWorkerThreadId?: LooseOptional<string>
  onOpenWorkerThread?: ChatConversationPaneProps['onOpenWorkerThread']
  onOpenRecalledMemory?: ChatConversationPaneProps['onOpenRecalledMemory']
  onOpenWorkspacePath?: (path: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  onCreateSessionBranch?: ChatConversationPaneProps['onCreateSessionBranch']
  onResolveConfirmation?: ChatConversationPaneProps['onResolveConfirmation']
  onSubmitInput?: (answer: string) => void | Promise<void>
  onRewindToMessage?: ChatConversationPaneProps['onRewindToMessage']
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  onDismissStickyDockItem?: (itemId: string) => void
  onResolvePreflightUserActionCard?: (result: UserActionCardResult) => void
}

export function ChatConversationSurface({
  browserScreenshotDisplayMode = 'original',
  composer,
  conversation,
  conversationRefreshKey,
  isLanding,
  landingSideLayout = 'default',
  preflightUserActionCard,
  showLandingWorkspaceControl = true,
  scrollRef,
  sessionId,
  streamSlot,
  workspaceVersion,
  variant = 'default',
  workspaceControl,
  onOpenBrowserLink,
  onOpenFileChange,
  selectedWorkerThreadId = null,
  onOpenWorkerThread,
  onOpenRecalledMemory,
  onOpenWorkspacePath,
  onReviewFileChanges,
  onCreateSessionBranch,
  onResolveConfirmation,
  onSubmitInput,
  onRewindToMessage,
  onTranslateThinkingBlock,
  onDismissStickyDockItem,
  onResolvePreflightUserActionCard,
}: ChatConversationSurfaceProps): ReactElement {
  const hasPreflightUserActionCard = !!preflightUserActionCard
  const mountConversationPaneLoader = shouldMountChatConversationPaneLoader({
    isLanding,
    hasPreflightUserActionCard,
  })
  const scheduleConversationPanePreload = shouldScheduleChatConversationPanePreload({
    isLanding,
    hasPreflightUserActionCard,
  })
  const ChatConversationPaneComponent = useChatConversationPaneLazyLoad(mountConversationPaneLoader)

  useEffect(() => {
    if (!scheduleConversationPanePreload) return

    return scheduleChatConversationPanePreload()
  }, [scheduleConversationPanePreload])

  if (isLanding && !preflightUserActionCard)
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

  return ChatConversationPaneComponent ? (
    <ChatConversationPaneComponent
      conversation={conversation}
      conversationRefreshKey={conversationRefreshKey}
      browserScreenshotDisplayMode={browserScreenshotDisplayMode}
      composer={composer}
      preflightUserActionCard={preflightUserActionCard}
      scrollRef={scrollRef}
      streamSlot={streamSlot}
      variant={variant}
      onOpenBrowserLink={onOpenBrowserLink}
      onOpenFileChange={onOpenFileChange}
      selectedWorkerThreadId={selectedWorkerThreadId}
      onOpenWorkerThread={onOpenWorkerThread}
      onOpenRecalledMemory={onOpenRecalledMemory}
      onOpenWorkspacePath={onOpenWorkspacePath}
      onReviewFileChanges={onReviewFileChanges}
      onCreateSessionBranch={onCreateSessionBranch}
      onResolveConfirmation={onResolveConfirmation}
      onSubmitInput={onSubmitInput}
      onRewindToMessage={onRewindToMessage}
      onTranslateThinkingBlock={onTranslateThinkingBlock}
      onDismissStickyDockItem={onDismissStickyDockItem}
      onResolvePreflightUserActionCard={onResolvePreflightUserActionCard}
    />
  ) : (
    <ChatConversationSkeleton variant={variant} composer={composer as Nullable<ReactElement>} />
  )
}
