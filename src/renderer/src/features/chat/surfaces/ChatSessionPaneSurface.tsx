/**
 * 会话面板表面负责把输入区作为插槽传入对话列。
 *
 * 依赖关系：
 *   ChatSessionPaneSurface
 *   └─ ChatConversationSurface（懒加载面板钩子见对应文件）
 */
import { type ReactElement, type ReactNode, type RefObject, useMemo } from 'react'

import type { ChatMessage, UserActionCard, UserActionCardResult } from '@shared/types'
import { ChatComposer, type ChatComposerControl } from '@components/chat/composer/ChatComposer'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import type {
  ChatConversationPaneProps,
  ChatConversationState,
} from '@components/chat/conversation/layout/ChatConversationPane'
import type { BrowserScreenshotDisplayMode } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import { ChatToolRenderCapabilitiesProvider } from '@hooks/chat/toolRender/chatToolRenderCapabilitiesContext'
import { createLiveChatToolRenderCapabilities } from '@hooks/chat/toolRender/createLiveChatToolRenderCapabilities'
import { ChatConversationSurface } from '@/features/chat/surfaces/ChatConversationSurface'

type ResolveConfirmationArgs = Parameters<
  NonNullable<ChatConversationPaneProps['onResolveConfirmation']>
>

export interface ChatSessionPaneComposerCapabilities {
  planModePreflightCard?: LooseOptional<UserActionCard>
  resolvePlanModePreflightCard?: (result: UserActionCardResult) => void
  restoreMessageToInput: (message: Nullable<ChatMessage>) => Promise<void>
  submitAwaitingInput: (answer: string) => void | Promise<void>
}

export interface ChatSessionPaneExecutionCapabilities {
  createSessionBranch?: (name: string) => Promise<void>
  dismissStickyDockItem: (itemId: string) => void
  resolveConfirmation: (...args: ResolveConfirmationArgs) => void | Promise<void>
  rewindToMessage: (messageId: string) => Promise<Nullable<ChatMessage>>
  translateThinkingBlock: NonNullable<ChatConversationPaneProps['onTranslateThinkingBlock']>
}

export interface ChatSessionPaneCapabilities {
  composer: ChatSessionPaneComposerCapabilities
  execution: ChatSessionPaneExecutionCapabilities
}

export interface ChatSessionPaneSurfaceProps {
  browserScreenshotDisplayMode?: BrowserScreenshotDisplayMode
  capabilities: ChatSessionPaneCapabilities
  composerControl: ChatComposerControl
  composerDensity?: 'default' | 'compact'
  conversation: ChatConversationState
  isLanding: boolean
  landingSideLayout?: 'default' | 'center' | 'centerDock'
  showLandingWorkspaceControl?: boolean
  scrollRef: RefObject<Nullable<HTMLDivElement>>
  sessionId: string
  streamSlot?: ReactNode
  conversationReadOnly?: boolean
  conversationRefreshKey?: number
  workspaceVersion: number
  variant?: 'default' | 'side'
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  getDvdAction?: ChatConversationPaneProps['getDvdAction']
}

export function ChatSessionPaneSurface({
  browserScreenshotDisplayMode = 'original',
  capabilities,
  composerControl,
  composerDensity = 'default',
  conversation,
  isLanding,
  landingSideLayout = 'default',
  showLandingWorkspaceControl = true,
  scrollRef,
  sessionId,
  streamSlot,
  conversationReadOnly = false,
  conversationRefreshKey,
  workspaceVersion,
  variant = 'default',
  onOpenBrowserLink,
  onOpenFileChange,
  onReviewFileChanges,
  getDvdAction,
}: ChatSessionPaneSurfaceProps): ReactElement {
  const toolRenderCapabilities = useMemo(() => createLiveChatToolRenderCapabilities(), [])
  const composer = <ChatComposer control={composerControl} density={composerDensity} />

  return (
    <ChatToolRenderCapabilitiesProvider value={toolRenderCapabilities}>
      <ChatConversationSurface
        composer={composer}
        browserScreenshotDisplayMode={browserScreenshotDisplayMode}
        conversation={conversation}
        conversationRefreshKey={conversationRefreshKey}
        isLanding={isLanding}
        landingSideLayout={landingSideLayout}
        preflightUserActionCard={capabilities.composer.planModePreflightCard}
        showLandingWorkspaceControl={showLandingWorkspaceControl}
        scrollRef={scrollRef}
        sessionId={sessionId}
        streamSlot={streamSlot}
        workspaceVersion={workspaceVersion}
        variant={variant}
        onOpenBrowserLink={onOpenBrowserLink}
        onOpenFileChange={onOpenFileChange}
        onReviewFileChanges={onReviewFileChanges}
        onCreateSessionBranch={optionalWhen(
          !conversationReadOnly,
          capabilities.execution.createSessionBranch
        )}
        onResolveConfirmation={optionalWhen(!conversationReadOnly, (...args) => {
          void capabilities.execution.resolveConfirmation(...args)
        })}
        onSubmitInput={optionalWhen(
          !conversationReadOnly,
          capabilities.composer.submitAwaitingInput
        )}
        onRewindToMessage={optionalWhen(!conversationReadOnly, async (messageId) => {
          const rewoundMessage = await capabilities.execution.rewindToMessage(messageId)
          await capabilities.composer.restoreMessageToInput(rewoundMessage)
        })}
        onTranslateThinkingBlock={optionalWhen(
          !conversationReadOnly,
          capabilities.execution.translateThinkingBlock
        )}
        onDismissStickyDockItem={optionalWhen(
          !conversationReadOnly,
          capabilities.execution.dismissStickyDockItem
        )}
        onResolvePreflightUserActionCard={optionalWhen(
          !conversationReadOnly,
          capabilities.composer.resolvePlanModePreflightCard
        )}
        getDvdAction={getDvdAction}
      />
    </ChatToolRenderCapabilitiesProvider>
  )
}
