/** 组合会话、输入区与交互回调；只读视图不提供写入回调。 */
import { type ReactElement, type ReactNode, type RefObject, useMemo } from 'react'
import type {
  ChatSuggestionItem,
  InteractionAnswer,
  UserActionCard,
  UserActionCardResult,
} from '@velaros/ipc/protocol'

import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import type { ChatConversationPaneProps, ConversationView } from '@velaros-ai/ui/conversation'
import {
  ChatToolRenderCapabilitiesProvider,
  useChatScrollNavigatorHidden,
} from '@velaros-ai/ui/conversation'
import { type ChatComposerControl, ChatSurfaceComposer } from '@velaros-ai/ui/conversation/composer'
import { Result } from '@velaros-ai/velaros/core/result'
import { Log, optionalWhen } from '@velaros-ai/velaros/core'

import { ChatContextUsageIndicator } from '@/components/chat/ChatContextUsageIndicator'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { ChatTaskUsageSummary } from '@/features/chat/components/ChatTaskUsageSummary'
import { ChatFeatureActions } from './ChatFeatureActions'
import { ChatConversationSurface } from '@/features/chat/surfaces/ChatConversationSurface'
import { sideChatScrollNavigatorVisibilityStore } from '@/features/chat/surfaces/chatScrollNavigatorStore'
import { createLiveChatToolRenderCapabilities } from '@/hooks/chat/createLiveChatToolRenderCapabilities'
import { resolveComposerFilePath } from '@/hooks/chat/composer/composerPersistence'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'
import { DesktopConversationComposerPortProvider } from '@/runtime/conversation/DesktopConversationComposerPortProvider'

interface ChatSessionPaneComposerCapabilities {
  preflightUserActionCard?: LooseOptional<UserActionCard>
  continueGoal: (input: string) => unknown | Promise<unknown>
  resolvePreflightUserActionCard?: (result: UserActionCardResult) => void
  suggestions: {
    landing: ChatSuggestionItem[]
    applyLandingSuggestion: (id: string) => void
  }
}

interface ChatSessionPaneExecutionCapabilities {
  answerInteraction: (
    sessionId: string,
    requestId: string,
    answer: InteractionAnswer
  ) => Promise<void>
}

interface ChatSessionPaneCapabilities {
  composer: ChatSessionPaneComposerCapabilities
  execution: ChatSessionPaneExecutionCapabilities
}

interface ChatSessionPaneSurfaceProps {
  capabilities: ChatSessionPaneCapabilities
  composerControl: ChatComposerControl
  conversation: ConversationView
  followLocked: boolean
  isLanding: boolean
  landingSideLayout?: 'default' | 'center' | 'centerDock'
  scrollRef: RefObject<Nullable<HTMLDivElement>>
  sessionId: string
  streamSlot?: ReactNode
  projectBound?: boolean
  conversationReadOnly?: boolean
  conversationRefreshKey?: string | number
  variant?: 'default' | 'side'
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  selectedWorkerThreadId?: LooseOptional<string>
  onOpenWorkerThread?: ChatConversationPaneProps['onOpenWorkerThread']
  onOpenProjectPath?: (path: string, focusLine?: number, mediaType?: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  onFollowLockedChange: (locked: boolean) => void
}

export function ChatSessionPaneSurface({
  capabilities,
  composerControl,
  conversation,
  followLocked,
  isLanding,
  landingSideLayout = 'default',
  scrollRef,
  sessionId,
  streamSlot,
  projectBound = false,
  conversationReadOnly = false,
  conversationRefreshKey,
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
  const { locale, t } = useI18n()
  const sideChatNavigatorHidden = useChatScrollNavigatorHidden(
    sideChatScrollNavigatorVisibilityStore
  )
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
    input: {
      ...composerControl.input,
      attachments: {
        ...composerControl.input.attachments,
        fileActions: onOpenProjectPath
          ? (file) => {
              const path = resolveComposerFilePath(file).trim()
              if (!path) return undefined
              return {
                open: () => onOpenProjectPath(path, undefined, file.type),
                reveal: async () => {
                  try {
                    Result.unwrap(await rendererIpc.system.revealPath(sessionId, path))
                  } catch (error) {
                    Log.tag('ChatSessionPane').caught('定位附件失败', error)
                    globalMessage.error({
                      title: t('chat.fileChangeOpenErrorTitle'),
                      description: translateAppErrorMessage(locale, error),
                    })
                  }
                },
              }
            }
          : undefined,
      },
    },
    slots: {
      ...composerControl.slots,
      afterInput: (
        <>
          {composerControl.slots?.afterInput ?? composerControl.input.chrome?.afterInput}
          {!conversationReadOnly && (
            <ChatFeatureActions
              key={sessionId}
              sessionId={sessionId}
              projectBound={projectBound}
              draft={composerControl.input.input.value}
              transcript={scrollRef}
            />
          )}
        </>
      ),
      contextUsageIndicator: (
        <>
          <ChatContextUsageIndicator variant="icon" />
          <ChatTaskUsageSummary sessionId={sessionId} />
        </>
      ),
    },
  }
  const composer = <ChatSurfaceComposer control={composerControlWithChrome} variant={variant} />

  return (
    <DesktopConversationComposerPortProvider>
      <ChatToolRenderCapabilitiesProvider value={toolRenderCapabilities}>
        <ChatConversationSurface
          composer={composer}
          conversation={conversation}
          conversationRefreshKey={conversationRefreshKey}
          followLocked={followLocked}
          isLanding={isLanding}
          landingSideLayout={landingSideLayout}
          landingSuggestions={capabilities.composer.suggestions.landing}
          preflightUserActionCard={capabilities.composer.preflightUserActionCard}
          scrollRef={scrollRef}
          streamSlot={streamSlot}
          variant={variant}
          // 侧边形态的宿主自带头部，导航栏显隐归那条头部；主聊天页没有独立头部，恒显示。
          scrollNavigatorHidden={variant === 'side' && sideChatNavigatorHidden}
          onOpenBrowserLink={onOpenBrowserLink}
          onOpenFileChange={onOpenFileChange}
          selectedWorkerThreadId={selectedWorkerThreadId}
          onOpenWorkerThread={onOpenWorkerThread}
          onOpenProjectPath={onOpenProjectPath}
          onReviewFileChanges={onReviewFileChanges}
          onAnswerInteraction={optionalWhen(
            !conversationReadOnly,
            (requestId: string, answer: InteractionAnswer) =>
              capabilities.execution.answerInteraction(sessionId, requestId, answer)
          )}
          onContinueGoal={optionalWhen(!conversationReadOnly, capabilities.composer.continueGoal)}
          onFollowLockedChange={onFollowLockedChange}
          onResolvePreflightUserActionCard={optionalWhen(
            !conversationReadOnly,
            capabilities.composer.resolvePreflightUserActionCard
          )}
          onSelectLandingSuggestion={optionalWhen(
            !conversationReadOnly,
            capabilities.composer.suggestions.applyLandingSuggestion
          )}
        />
      </ChatToolRenderCapabilitiesProvider>
    </DesktopConversationComposerPortProvider>
  )
}
