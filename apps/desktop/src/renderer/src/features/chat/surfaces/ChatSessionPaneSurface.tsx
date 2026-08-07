/**
 * 域：会话面板表面——把输入区作为插槽传入对话列，并把能力面接到对话列的回调上。
 *
 * 依赖关系：
 *   ChatSessionPaneSurface
 *   └─ ChatConversationSurface（懒加载面板钩子见对应文件）
 *
 * ## 只读会话是**剥能力**，不是禁按钮（安全门口径）
 * `conversationReadOnly` 为真时，所有会写回会话的回调（确认、提交输入、继续目标、回溯、翻译、
 * 关闭常驻卡、解决预检卡、选落地建议）一律经 `optionalWhen` 变成**不存在**，而不是传进去再 disable。
 * 判据：下游只要拿到回调就可能有路径调用它（键盘、程序化触发、mod 渲染档）；「没有这个能力」比
 * 「有但被禁用」少一整类绕过。加新的写类回调时照抄这个形状。
 *
 * ## 能力面按域分两组（composer / execution）
 * 不是随意分组：composer 组归输入区的生命周期，execution 组归执行链路。新增回调先判它属于哪一域，
 * 别把 `ChatSessionPaneCapabilities` 摊平成扁平总线（那正是 `UseChatReturn` 51 成员的老路，§4.1）。
 */
import { type ReactElement, type ReactNode, type RefObject, useMemo } from 'react'
import type {
  ChatSuggestionItem,
  UserActionCard,
  UserActionCardResult,
} from '@velaros-ai/agent/protocol'
import { isPresent, optionalWhen, optionalWhenLazy } from '@velaros-ai/core'
import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import type {
  ChatConversationPaneProps,
  ConversationRewindPlan,
  ConversationView,
} from '@velaros-ai/ui/conversation'
import { ChatToolRenderCapabilitiesProvider } from '@velaros-ai/ui/conversation'
import { ChatThinkingVisibilityProvider } from '@velaros-ai/ui/conversation'
import { ChatComposer, type ChatComposerControl } from '@velaros-ai/ui/conversation/composer'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type { WorkspaceSessionControlProps } from '@components/business/workspace/workspaceSessionControl.shared'
import { ChatContextUsageIndicator } from '@components/chat/ChatContextUsageIndicator'
import type { BrowserScreenshotDisplayMode } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import { useSessionEngineBinding } from '@hooks/chat/composer/useSessionEngineBinding'
import type { ChatMessage } from '@hooks/chat/runtime/models/chatTypes'
import { createLiveChatToolRenderCapabilities } from '@hooks/chat/toolRender/createLiveChatToolRenderCapabilities'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { ChatConversationSurface } from '@/features/chat/surfaces/ChatConversationSurface'
import { useSideChatScrollNavigatorHidden } from '@/features/chat/surfaces/chatScrollNavigatorStore'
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
  buildRewindPlanForMessage: (
    messageId: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => Nullable<ConversationRewindPlan>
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
  onOpenProjectPath?: (path: string) => unknown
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
  onOpenProjectPath,
  onReviewFileChanges,
  onFollowLockedChange,
}: ChatSessionPaneSurfaceProps): ReactElement {
  const globalMessage = useGlobalMessage()
  const sideChatNavigatorHidden = useSideChatScrollNavigatorHidden()
  const toolRenderCapabilities = useMemo(
    () => createLiveChatToolRenderCapabilities((notice) => globalMessage.open(notice)),
    [globalMessage]
  )
  // PERF GUARD: composer 是每个可交互会话的必需 UI，必须与 transcript 同批解析和提交。
  // 不要在 transcript 绘制后再 lazy/双 RAF 挂载：workspace chrome 的 Suspense 切换会重挂
  // ChatPane，进而重跑延迟流程，并在 dev 下形成数秒 composer 模块瀑布。
  // pass-5：ChatComposer 不再硬编上下文用量指示器（读会话运行态，宿主耦合），改由宿主经插槽注入。
  //
  // 外部引擎会话**整格不注入**：这个仪表是 Velar 上下文治理的投影——百分比拿 Velar 选中模型的
  // 上下文窗口去算 Velar 侧转录，而引擎自管上下文与压缩（Velar 侧 turnContexts /
  // lastContextUsageEstimate 恒空）。指望它「自然隐身」不成立：icon 档传的是 includeEmpty:true，
  // usage 永不为 null，于是零消息的引擎会话上也常驻一个恒 0% 的仪表 + 一条无意义的 tooltip。
  const engineBinding = useSessionEngineBinding(sessionId)
  const composerControlWithChrome: ChatComposerControl = {
    ...composerControl,
    slots: {
      ...composerControl.slots,
      contextUsageIndicator: optionalWhenLazy(!isPresent(engineBinding), () => (
        <ChatContextUsageIndicator variant="icon" />
      )),
    },
  }
  const composer = <ChatComposer control={composerControlWithChrome} density={composerDensity} />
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
            // 侧边形态的宿主自带头部，导航栏显隐归那条头部；主聊天页没有独立头部，恒显示。
            scrollNavigatorHidden={variant === 'side' && sideChatNavigatorHidden}
            onOpenBrowserLink={onOpenBrowserLink}
            onOpenFileChange={onOpenFileChange}
            selectedWorkerThreadId={selectedWorkerThreadId}
            onOpenWorkerThread={onOpenWorkerThread}
            onOpenProjectPath={onOpenProjectPath}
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
              const rewoundMessage = await capabilities.execution.rewindToMessage(
                messageId,
                options
              )
              await capabilities.composer.restoreMessageToInput(rewoundMessage)
            })}
            // 绑住本 pane 正在渲染的 sessionId：裸传的话实现层会回落到「活跃会话」，
            // 侧边栏 / 非活跃面板上算出来的就是别的会话的预览。
            getRewindPlan={optionalWhen(!conversationReadOnly, (messageId) =>
              capabilities.execution.buildRewindPlanForMessage(messageId, { sessionId })
            )}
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
