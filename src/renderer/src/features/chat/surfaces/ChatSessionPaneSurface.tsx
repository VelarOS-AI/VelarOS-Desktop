/**
 * 会话面板表面负责把输入区作为插槽传入对话列。
 *
 * 依赖关系：
 *   ChatSessionPaneSurface
 *   └─ ChatConversationSurface（懒加载面板钩子见对应文件）
 */
import {
  lazy,
  type ReactElement,
  type ReactNode,
  type RefObject,
  Suspense,
  useEffect,
  useMemo,
  useState,
} from 'react'

import type { ChatMessage, UserActionCard, UserActionCardResult } from '@velaros/core/types'

import type { WorkspaceSessionControlProps } from '@components/business/workspace/workspaceSessionControl.shared'
import type { ChatComposerControl } from '@components/chat/composer/ChatComposer'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import type {
  ChatConversationPaneProps,
  ChatConversationState,
} from '@components/chat/conversation/layout/ChatConversationPane'
import type { BrowserScreenshotDisplayMode } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import { ChatToolRenderCapabilitiesProvider } from '@hooks/chat/toolRender/chatToolRenderCapabilitiesContext'
import { createLiveChatToolRenderCapabilities } from '@hooks/chat/toolRender/createLiveChatToolRenderCapabilities'
import { useTimerScope } from '@hooks/generic'
import { ChatConversationSurface } from '@/features/chat/surfaces/ChatConversationSurface'

const LazyChatComposer = lazy(async () =>
  import('@components/chat/composer/ChatComposer').then((module) => ({
    default: module.ChatComposer,
  }))
)

type ResolveConfirmationArgs = Parameters<
  NonNullable<ChatConversationPaneProps['onResolveConfirmation']>
>

function useDeferredComposerMount(defer: boolean): boolean {
  const [mounted, setMounted] = useState(!defer)
  const timers = useTimerScope('ChatSessionPaneSurface.deferredComposer')

  useEffect(() => {
    if (!defer) {
      setMounted(true)
      return
    }

    setMounted(false)
    let secondFrame: Nullable<ReturnType<typeof timers.nextFrame>> = null
    const firstFrame = timers.nextFrame(
      () => {
        secondFrame = timers.nextFrame(() => setMounted(true), {
          label: 'chat.composer.ready',
        })
      },
      { label: 'chat.composer.afterTranscriptPaint' }
    )

    return () => {
      firstFrame.cancel()
      secondFrame?.cancel()
    }
  }, [defer, timers])

  return mounted
}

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
  conversation: ChatConversationState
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
  variant?: 'default' | 'side'
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  selectedWorkerThreadId?: LooseOptional<string>
  onOpenWorkerThread?: ChatConversationPaneProps['onOpenWorkerThread']
  onOpenRecalledMemory?: ChatConversationPaneProps['onOpenRecalledMemory']
  onOpenWorkspacePath?: (path: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

export function ChatSessionPaneSurface({
  browserScreenshotDisplayMode = 'original',
  capabilities,
  composerControl,
  composerDensity = 'default',
  conversation,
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
  variant = 'default',
  onOpenBrowserLink,
  onOpenFileChange,
  selectedWorkerThreadId = null,
  onOpenWorkerThread,
  onOpenRecalledMemory,
  onOpenWorkspacePath,
  onReviewFileChanges,
}: ChatSessionPaneSurfaceProps): ReactElement {
  const toolRenderCapabilities = useMemo(() => createLiveChatToolRenderCapabilities(), [])
  const composerMounted = useDeferredComposerMount(!isLanding && !conversation.messages.isEmpty)
  const composer = composerMounted ? (
    <Suspense fallback={null}>
      <LazyChatComposer control={composerControl} density={composerDensity} />
    </Suspense>
  ) : null

  return (
    <ChatToolRenderCapabilitiesProvider value={toolRenderCapabilities}>
      <ChatConversationSurface
        composer={composer}
        browserScreenshotDisplayMode={browserScreenshotDisplayMode}
        conversation={conversation}
        conversationRefreshKey={conversationRefreshKey}
        isLanding={isLanding}
        landingSideLayout={landingSideLayout}
        workspaceControl={landingWorkspaceControl}
        preflightUserActionCard={capabilities.composer.planModePreflightCard}
        showLandingWorkspaceControl={showLandingWorkspaceControl}
        scrollRef={scrollRef}
        sessionId={sessionId}
        streamSlot={streamSlot}
        workspaceVersion={workspaceVersion}
        variant={variant}
        onOpenBrowserLink={onOpenBrowserLink}
        onOpenFileChange={onOpenFileChange}
        selectedWorkerThreadId={selectedWorkerThreadId}
        onOpenWorkerThread={onOpenWorkerThread}
        onOpenRecalledMemory={onOpenRecalledMemory}
        onOpenWorkspacePath={onOpenWorkspacePath}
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
        onResolvePreflightUserActionCard={optionalWhen(
          !conversationReadOnly,
          capabilities.composer.resolvePlanModePreflightCard
        )}
      />
    </ChatToolRenderCapabilitiesProvider>
  )
}
