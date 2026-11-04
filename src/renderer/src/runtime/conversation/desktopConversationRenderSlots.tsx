import { lazy, type ReactElement, Suspense } from 'react'

import type {
  ConversationRenderSlots,
  ConversationStickyDockContent,
} from '@velaros-ai/ui/conversation'
import { isEmpty } from '@velaros-ai/velaros/core'

import { GoalDockCard } from '@/components/business/GoalDockCard'
import { ChatRunningRuntimeMark } from '@/components/chat/conversation/ChatRunningRuntimeMark'
import { MessageFileChangeSummary } from '@/components/chat/conversation/MessageFileChangeSummary'
import { MessageTransactionChanges } from '@/components/chat/conversation/MessageTransactionChanges'
import { UserActionCard } from '@/components/chat/conversation/UserActionCard'
import {
  ChatMessageRenderFailureAlert,
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import { BrowserScreenshotGroup } from '@/features/browser/BrowserScreenshotGroup'

import {
  restoreConversationBlockForProduct,
  restoreConversationWorkerThreadForProduct,
} from './projectProductConversationForUi'

const LazyWorkerThreadPanel = lazy(async () =>
  import('@/components/chat/conversation/worker-threads/WorkerThreadPanel').then((module) => ({
    default: module.WorkerThreadPanel,
  }))
)

const renderConversationCardContent = (
  content: ConversationStickyDockContent
): Nullable<ReactElement> => {
  switch (content.kind) {
    case 'preflight-action':
      return (
        <UserActionCard
          card={content.card}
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
  browserScreenshotGroup: ({ blocks, displayMode, sessionId }) => (
    <BrowserScreenshotGroup
      key="browser-screenshots"
      blocks={blocks.map(restoreConversationBlockForProduct)}
      displayMode={displayMode}
      sessionId={sessionId}
    />
  ),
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
      {message.role === 'assistant' && isEmpty(message.blocks) && (
        <MessageTransactionChanges message={message} />
      )}
    </RenderErrorBoundary>
  ),
  // 回答末尾的本轮改动卡（项目会话）：改了哪些文件、各增删多少行，展开看差异、点开进项目舞台；不带回推。
  messageFileChangeSummary: ({ message, sessionId, onOpenEntry, onReviewEntries }) => (
    <MessageFileChangeSummary
      message={message}
      sessionId={sessionId}
      onOpenEntry={onOpenEntry}
      onReviewEntries={onReviewEntries}
    />
  ),
  // 运行中那一行的执行体标记（替换槽）：画 Velar 帆标。
  runningRuntimeMark: () => <ChatRunningRuntimeMark />,
}

export const desktopConversationRenderSlots: ConversationRenderSlots =
  desktopConversationRenderSlotsImplementation
