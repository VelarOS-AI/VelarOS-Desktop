import { lazy, type ReactElement, Suspense } from 'react'
import type {
  ConversationRenderSlots,
  ConversationStickyDockContent,
} from '@velaros-ai/ui/conversation'

import { GoalDockCard } from '@components/business/session'
import { ChatRunningRuntimeMark } from '@components/chat/conversation/ChatRunningRuntimeMark'
import { AskUserCarousel } from '@components/chat/conversation/tools/AskUserCarousel'
import { CapabilityAutoApprovalNoticeCard } from '@components/chat/conversation/tools/CapabilityAutoApprovalNoticeCard'
import { UserActionCard } from '@components/chat/conversation/tools/UserActionCard'
import { shouldRenderUserActionCard } from '@components/chat/conversation/tools/userActionCardVisibility'
import {
  ChatMessageRenderFailureAlert,
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@components/shell/RenderErrorBoundary'
import { BrowserScreenshotGroup } from '@/features/browser/BrowserScreenshotGroup'
import { BrowserWorkspaceConnected } from '@/features/browser/browserWorkspacePresentation'
import { ProjectAutoApprovalNoticeCard } from '@/features/project/ProjectAutoApprovalNoticeCard'

import {
  restoreConversationBlockForProduct,
  restoreConversationWorkerThreadForProduct,
} from './projectProductConversationForUi'

const LazyWorkerThreadPanel = lazy(async () =>
  import('@components/chat/conversation/worker-threads/WorkerThreadPanel').then((module) => ({
    default: module.WorkerThreadPanel,
  }))
)

const renderConversationCardContent = (
  content: ConversationStickyDockContent
): Nullable<ReactElement> => {
  switch (content.kind) {
    case 'project-auto-approval':
      return <ProjectAutoApprovalNoticeCard notice={content.notice} onDismiss={content.onDismiss} />
    case 'preflight-action':
      return (
        <UserActionCard
          block={{ type: 'user-action-card', card: content.card }}
          sessionId={content.sessionId}
          onActionComplete={content.onResolve}
          onOpenArtifact={content.onOpenArtifact}
        />
      )
    case 'goal-lifecycle':
      return (
        <GoalDockCard
          model={content.model}
          busy={content.busy}
          onAction={content.onAction}
          onContinue={content.onContinue}
        />
      )
    default:
      return null
  }
}

type CompatibleConversationRenderSlots = ConversationRenderSlots &
  Readonly<{
    conversationCardContent: typeof renderConversationCardContent
    stickyDockItemContent: typeof renderConversationCardContent
  }>

/**
 * desktop 侧的会话 render-slot 实现：把 conversation-ui 管线的注入面绑到宿主专属黑名单卡件 + viewmodel 容器。
 * 在 `I18nProvider` 处经 `ConversationRenderSlotsProvider` 注入，包内分发器（`MessageContentBlock` /
 * `AssistantMessageBubble` / `ChatConversationPane`）因此不再硬 import 这些宿主件。
 */
const desktopConversationRenderSlotsImplementation: CompatibleConversationRenderSlots = {
  capabilityAutoApprovalNotice: ({ block }) => <CapabilityAutoApprovalNoticeCard block={block} />,
  // 旧会话里存着的定时任务提案与标记任务块只读不画。
  scheduledTaskProposal: () => null,
  flaggedTaskSuggestion: () => null,
  browserScreenshotGroup: ({ blocks, displayMode, sessionId }) =>
    BrowserWorkspaceConnected ? (
      <BrowserScreenshotGroup
        key="browser-screenshots"
        blocks={blocks.map(restoreConversationBlockForProduct)}
        displayMode={displayMode}
        sessionId={sessionId}
      />
    ) : null,
  workerThreadPanel: ({ threads, sessionId, variant, selectedThreadId, onOpenThread }) => (
    <Suspense fallback={null}>
      <LazyWorkerThreadPanel
        threads={threads.map(restoreConversationWorkerThreadForProduct)}
        sessionId={sessionId}
        variant={variant}
        selectedThreadId={selectedThreadId}
        onOpenThread={onOpenThread}
      />
    </Suspense>
  ),
  // block-dispatch viewmodel 容器 slot（pass-3b2）：包内 MessageContentBlock 分发到这些宿主薄容器。
  systemToolInstall: () => null,
  askUser: ({ block, sessionId, disabled, onActionComplete }) => (
    <AskUserCarousel
      block={block}
      sessionId={sessionId}
      disabled={disabled}
      onActionComplete={onActionComplete}
    />
  ),
  userActionCard: ({
    block,
    sessionId,
    disabled,
    onActionComplete,
    onOpenArtifact,
  }) =>
    shouldRenderUserActionCard(block) ? (
      <UserActionCard
        block={block}
        sessionId={sessionId}
        disabled={disabled}
        onActionComplete={onActionComplete}
        onOpenArtifact={onOpenArtifact}
      />
    ) : null,
  // 会话卡片内容：宿主渲染专属卡并处理回传、导航与 i18n；身份一律读 `content.kind`。
  conversationCardContent: renderConversationCardContent,
  // 已发布 UI 0.2.8 仍从旧槽名读取；与新槽共用同一渲染器，避免版本交界期启动崩溃。
  stickyDockItemContent: renderConversationCardContent,
  // 单消息渲染错误边界（含 staleModuleRecovery 自愈耦合，留宿主）。
  renderMessageBoundary: ({ message, children }) => (
    <RenderErrorBoundary
      scope="chat-message"
      resetKeys={[message]}
      selfHeal={renderErrorSelfHealPort}
      fallback={(error, reset) => <ChatMessageRenderFailureAlert error={error} onRetry={reset} />}
    >
      {children}
    </RenderErrorBoundary>
  ),
  messageFileChangeSummary: () => null,
  // 运行中那一行的执行体标记（替换槽）：画 Velar 帆标。
  runningRuntimeMark: () => <ChatRunningRuntimeMark />,
}

export const desktopConversationRenderSlots: ConversationRenderSlots =
  desktopConversationRenderSlotsImplementation
