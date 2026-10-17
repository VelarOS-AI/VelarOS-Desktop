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
import type {
  ChatSuggestionItem,
  UserActionCard,
  UserActionCardResult,
} from '@velaros/ipc/protocol'

import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import type { ChatConversationPaneProps, ConversationView } from '@velaros-ai/ui/conversation'
import { ChatConversationSkeleton } from '@velaros-ai/ui/conversation'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ChatModelWaitNotice } from '@/components/chat/conversation/ChatModelWaitNotice'
import { ChatLandingPane } from '@/components/chat/panes/ChatLandingPane'
import type { BrowserScreenshotDisplayMode } from '@/features/browser/BrowserScreenshotGroup'
import {
  scheduleChatConversationPanePreload,
  useChatConversationPaneLazyLoad,
} from '@/features/chat/hooks/useChatConversationPaneLazyLoad'
import { bindInteractionKeyboard } from '@/runtime/conversation/interactionKeyboard'
import { projectUserActionCardForConversationUi } from '@/runtime/conversation/projectProductConversationForUi'
import {
  shouldMountChatConversationPaneLoader,
  shouldScheduleChatConversationPanePreload,
} from '@/utils/chat/chatConversationPaneLazyLoad.utils'

type ChatConversationSurfaceVariant = 'default' | 'side'

interface ChatConversationSurfaceProps {
  browserScreenshotDisplayMode?: BrowserScreenshotDisplayMode
  composer: ReactNode
  conversation: ConversationView
  conversationRefreshKey?: string | number
  followLocked: boolean
  isLanding: boolean
  landingSideLayout?: 'default' | 'center' | 'centerDock'
  preflightUserActionCard?: LooseOptional<UserActionCard>
  showLandingWorkspaceControl?: boolean
  scrollRef: RefObject<Nullable<HTMLDivElement>>
  /** 宿主收起了滚动导航栏；只有自带头部的宿主（侧边聊天）会传。 */
  scrollNavigatorHidden?: boolean
  sessionId: string
  streamSlot?: ReactNode
  workspaceVersion: number
  workspaceSpace: WorkspaceSpaceKind
  variant?: ChatConversationSurfaceVariant
  workspaceControl?: ComponentProps<typeof ChatLandingPane>['workspaceControl']
  landingSuggestions?: ChatSuggestionItem[]
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  selectedWorkerThreadId?: LooseOptional<string>
  onOpenWorkerThread?: ChatConversationPaneProps['onOpenWorkerThread']
  onOpenProjectPath?: (path: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  onAnswerInteraction?: ChatConversationPaneProps['onAnswerInteraction']
  onContinueGoal?: ChatConversationPaneProps['onContinueGoal']
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  onFollowLockedChange: (locked: boolean) => void
  onResolvePreflightUserActionCard?: (result: UserActionCardResult) => void
  onSelectLandingSuggestion?: (id: string) => void
}

export function ChatConversationSurface({
  browserScreenshotDisplayMode = 'original',
  composer,
  conversation,
  conversationRefreshKey,
  followLocked,
  isLanding,
  landingSideLayout = 'default',
  preflightUserActionCard,
  showLandingWorkspaceControl = true,
  scrollRef,
  scrollNavigatorHidden = false,
  sessionId,
  streamSlot,
  workspaceVersion,
  workspaceSpace,
  variant = 'default',
  workspaceControl,
  landingSuggestions,
  onOpenBrowserLink,
  onOpenFileChange,
  selectedWorkerThreadId = null,
  onOpenWorkerThread,
  onOpenProjectPath,
  onReviewFileChanges,
  onAnswerInteraction,
  onContinueGoal,
  onTranslateThinkingBlock,
  onFollowLockedChange,
  onResolvePreflightUserActionCard,
  onSelectLandingSuggestion,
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
    const root = scrollRef.current
    if (root && onAnswerInteraction) return bindInteractionKeyboard(root)
    return undefined
  }, [
    ChatConversationPaneComponent,
    scrollRef,
    onAnswerInteraction,
    isLanding,
    conversationRefreshKey,
    sessionId,
  ])

  useEffect(() => {
    if (!scheduleConversationPanePreload) return

    return scheduleChatConversationPanePreload()
  }, [scheduleConversationPanePreload])

  if (isLanding && !preflightUserActionCard)
    return (
      <ChatLandingPane
        sessionId={sessionId}
        workspaceSpace={workspaceSpace}
        workspaceVersion={workspaceVersion}
        composer={composer}
        sideLayout={landingSideLayout}
        showWorkspaceControl={showLandingWorkspaceControl}
        variant={variant}
        workspaceControl={workspaceControl}
        suggestions={landingSuggestions}
        onSelectSuggestion={onSelectLandingSuggestion}
      />
    )

  return ChatConversationPaneComponent ? (
    <ChatConversationPaneComponent
      conversation={conversation}
      conversationRefreshKey={conversationRefreshKey}
      browserScreenshotDisplayMode={browserScreenshotDisplayMode}
      composer={composer}
      followLocked={followLocked}
      preflightUserActionCard={
        preflightUserActionCard
          ? projectUserActionCardForConversationUi(preflightUserActionCard)
          : preflightUserActionCard
      }
      scrollRef={scrollRef}
      scrollNavigatorHidden={scrollNavigatorHidden}
      streamSlot={
        <>
          <ChatModelWaitNotice sessionId={sessionId} />
          {streamSlot}
        </>
      }
      variant={variant}
      onOpenBrowserLink={onOpenBrowserLink}
      onOpenFileChange={onOpenFileChange}
      selectedWorkerThreadId={selectedWorkerThreadId}
      onOpenWorkerThread={onOpenWorkerThread}
      onOpenProjectPath={onOpenProjectPath}
      onReviewFileChanges={onReviewFileChanges}
      onAnswerInteraction={onAnswerInteraction}
      onContinueGoal={onContinueGoal}
      onTranslateThinkingBlock={onTranslateThinkingBlock}
      onFollowLockedChange={onFollowLockedChange}
      onResolvePreflightUserActionCard={onResolvePreflightUserActionCard}
    />
  ) : (
    <ChatConversationSkeleton variant={variant} composer={composer as Nullable<ReactElement>} />
  )
}
