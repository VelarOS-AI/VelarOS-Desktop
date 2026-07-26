/**
 * 会话面板表面负责把输入区作为插槽传入对话列。
 *
 * 依赖关系：
 *   ChatSessionPaneSurface
 *   └─ ChatConversationSurface（懒加载面板钩子见对应文件）
 */
import { type ReactElement, type ReactNode, type RefObject, useMemo } from 'react'
import type { FileChangeSummaryListEntry } from '@velaros-ai/conversation-ui'
import type {
  ChatConversationPaneProps,
  ConversationView,
} from '@velaros-ai/conversation-ui'
import { ChatToolRenderCapabilitiesProvider } from '@velaros-ai/conversation-ui'
import { ChatThinkingVisibilityProvider } from '@velaros-ai/conversation-ui'
import { ChatComposer, type ChatComposerControl } from '@velaros-ai/conversation-ui/composer'
import { optionalWhen } from '@velaros-ai/core'
import type {
  ChatSuggestionItem,
  UserActionCard,
  UserActionCardResult,
} from '@velaros-ai/core/types'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type { WorkspaceSessionControlProps } from '@components/business/workspace/workspaceSessionControl.shared'
import { ChatContextUsageIndicator } from '@components/chat/ChatContextUsageIndicator'
import type { BrowserScreenshotDisplayMode } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import type { ChatMessage } from '@hooks/chat/runtime/models/chatTypes'
import { createLiveChatToolRenderCapabilities } from '@hooks/chat/toolRender/createLiveChatToolRenderCapabilities'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { ChatConversationSurface } from '@/features/chat/surfaces/ChatConversationSurface'
import { DesktopConversationComposerPortProvider } from '@/runtime/conversation/DesktopConversationComposerPortProvider'

type ResolveConfirmationArgs = Parameters<
  NonNullable<ChatConversationPaneProps['onResolveConfirmation']>
>

export interface ChatSessionPaneComposerCapabilities {
  planModePreflightCard?: LooseOptional<UserActionCard>
  continueGoal: (input: string) => unknown | Promise<unknown>
  resolvePlanModePreflightCard?: (result: UserActionCardResult) => void
  restoreMessageToInput: (message: Nullable<ChatMessage>) => Promise<void>
  submitAwaitingInput: (answer: string) => void | Promise<void>
  suggestions: {
    landing: ChatSuggestionItem[]
    applyLandingSuggestion: (id: string) => void
  }
}

export interface ChatSessionPaneExecutionCapabilities {
  dismissStickyDockItem: (itemId: string) => void
  resolveConfirmation: (...args: ResolveConfirmationArgs) => void | Promise<void>
  rewindToMessage: (
    messageId: string,
    options?: { restoreFiles?: boolean }
  ) => Promise<Nullable<ChatMessage>>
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
  conversation: ConversationView
  followLocked: boolean
  isLanding: boolean
  landingWorkspaceControl?: Pick<
    WorkspaceSessionControlProps,
    | 'browserStartPageActive'
    | 'mode'
    | 'onCloseBrowserStartPage'
    | 'onOpenBrowserStartPage'
    | 'readOnly'
    | 'showAddButton'
    | 'variant'
  >
  landingSideLayout?: 'default' | 'center' | 'centerDock'
  showLandingWorkspaceControl?: boolean
  scrollRef: RefObject<Nullable<HTMLDivElement>>
  sessionId: string
  streamSlot?: ReactNode
  conversationReadOnly?: boolean
  conversationRefreshKey?: string | number
  workspaceVersion: number
  workspaceSpace: WorkspaceSpaceKind
  variant?: 'default' | 'side'
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  selectedWorkerThreadId?: LooseOptional<string>
  onOpenWorkerThread?: ChatConversationPaneProps['onOpenWorkerThread']
  onOpenWorkspacePath?: (path: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  onFollowLockedChange: (locked: boolean) => void
}

export function ChatSessionPaneSurface({
  browserScreenshotDisplayMode = 'original',
  capabilities,
  composerControl,
  composerDensity = 'default',
  conversation,
  followLocked,
  isLanding,
  landingWorkspaceControl,
  landingSideLayout = 'default',
  showLandingWorkspaceControl = true,
  scrollRef,
  sessionId,
  streamSlot,
  conversationReadOnly = false,
  conversationRefreshKey,
  workspaceVersion,
  workspaceSpace,
  variant = 'default',
  onOpenBrowserLink,
  onOpenFileChange,
  selectedWorkerThreadId = null,
  onOpenWorkerThread,
  onOpenWorkspacePath,
  onReviewFileChanges,
  onFollowLockedChange,
}: ChatSessionPaneSurfaceProps): ReactElement {
  const globalMessage = useGlobalMessage()
  const toolRenderCapabilities = useMemo(
    () => createLiveChatToolRenderCapabilities((notice) => globalMessage.open(notice)),
    [globalMessage]
  )
  // PERF GUARD: composer 是每个可交互会话的必需 UI，必须与 transcript 同批解析和提交。
  // 不要在 transcript 绘制后再 lazy/双 RAF 挂载：workspace chrome 的 Suspense 切换会重挂
  // ChatPane，进而重跑延迟流程，并在 dev 下形成数秒 composer 模块瀑布。
  // pass-5：ChatComposer 不再硬编上下文用量指示器（读会话运行态，宿主耦合），改由宿主经插槽注入。
  const composerControlWithChrome: ChatComposerControl = {
    ...composerControl,
    slots: {
      ...composerControl.slots,
      contextUsageIndicator: <ChatContextUsageIndicator variant="icon" />,
    },
  }
  const composer = (
    <ChatComposer control={composerControlWithChrome} density={composerDensity} />
  )
  const showThinkingProcess = composerControl.input.thinkingVisibility?.value ?? true

  return (
    <DesktopConversationComposerPortProvider>
      <ChatThinkingVisibilityProvider visible={showThinkingProcess}>
        <ChatToolRenderCapabilitiesProvider value={toolRenderCapabilities}>
        <ChatConversationSurface
          composer={composer}
          browserScreenshotDisplayMode={browserScreenshotDisplayMode}
          conversation={conversation}
          conversationRefreshKey={conversationRefreshKey}
          followLocked={followLocked}
          isLanding={isLanding}
          landingSideLayout={landingSideLayout}
          workspaceControl={landingWorkspaceControl}
          landingSuggestions={capabilities.composer.suggestions.landing}
          preflightUserActionCard={capabilities.composer.planModePreflightCard}
          showLandingWorkspaceControl={showLandingWorkspaceControl}
          scrollRef={scrollRef}
          sessionId={sessionId}
          streamSlot={streamSlot}
          workspaceVersion={workspaceVersion}
          workspaceSpace={workspaceSpace}
          variant={variant}
          onOpenBrowserLink={onOpenBrowserLink}
          onOpenFileChange={onOpenFileChange}
          selectedWorkerThreadId={selectedWorkerThreadId}
          onOpenWorkerThread={onOpenWorkerThread}
          onOpenWorkspacePath={onOpenWorkspacePath}
          onReviewFileChanges={onReviewFileChanges}
          onResolveConfirmation={optionalWhen(!conversationReadOnly, (...args) => {
            void capabilities.execution.resolveConfirmation(...args)
          })}
          onSubmitInput={optionalWhen(
            !conversationReadOnly,
            capabilities.composer.submitAwaitingInput
          )}
          onContinueGoal={optionalWhen(!conversationReadOnly, capabilities.composer.continueGoal)}
          onRewindToMessage={optionalWhen(!conversationReadOnly, async (messageId, options) => {
            const rewoundMessage = await capabilities.execution.rewindToMessage(messageId, options)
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
          onFollowLockedChange={onFollowLockedChange}
          onResolvePreflightUserActionCard={optionalWhen(
            !conversationReadOnly,
            capabilities.composer.resolvePlanModePreflightCard
          )}
          onSelectLandingSuggestion={optionalWhen(
            !conversationReadOnly,
            capabilities.composer.suggestions.applyLandingSuggestion
          )}
        />
      </ChatToolRenderCapabilitiesProvider>
    </ChatThinkingVisibilityProvider>
    </DesktopConversationComposerPortProvider>
  )
}
