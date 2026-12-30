import { lazy, type ReactElement, Suspense } from 'react'

import {
  type ConversationCardContent,
  type ConversationRenderSlots,
  extractMessageText,
} from '@velaros-ai/ui/conversation'

import { GoalDockCard } from '@/components/business/GoalDockCard'
import { ReviewAfterMessage } from '@/components/chat/conversation/ConversationReview'
import { ChatForkButton } from '@/components/chat/conversation/ChatForkButton'
import { ChatForwardButton } from '@/components/chat/conversation/ChatForwardButton'
import { MessageFileChangeSummary } from '@/components/chat/conversation/MessageFileChangeSummary'
import { DesktopSailMark } from '@/components/DesktopSailMark'
import { UserActionCard } from '@/components/chat/conversation/UserActionCard'
import {
  ChatMessageRenderFailureAlert,
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'

const InlineChatChart = lazy(() =>
  import('@/components/chat/conversation/InlineChatChart').then((module) => ({
    default: module.InlineChatChart,
  }))
)
function FeatureChart({ code, isStreaming }: { code: string; isStreaming: boolean }): ReactElement {
  return (
    <Suspense fallback={null}>
      <InlineChatChart code={code} isStreaming={isStreaming} />
    </Suspense>
  )
}

const LazyWorkerThreadPanel = lazy(async () =>
  import('@/components/chat/conversation/worker-threads/WorkerThreadPanel').then((module) => ({
    default: module.WorkerThreadPanel,
  }))
)

const renderConversationCardContent = (
  content: ConversationCardContent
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

/**
 * desktop 侧的会话 render-slot 实现：把 conversation-ui 管线的注入面绑到宿主专属黑名单卡件 + viewmodel 容器。
 * 在 `I18nProvider` 处经 `ConversationRenderSlotsProvider` 注入，包内分发器（`MessageContentBlock` /
 * `AssistantMessageBubble` / `ChatConversationPane`）因此不再硬 import 这些宿主件。
 */
export const desktopConversationRenderSlots: ConversationRenderSlots = {
  assistantFooterActions: ({ message, sessionId }) => (
    <>
      <ChatForkButton messageId={message.id} sessionId={sessionId} />
      <ChatForwardButton messageId={message.id} sessionId={sessionId} />
    </>
  ),
  workerThreadPanel: ({ threads, sessionId, variant, selectedThreadId, onOpenThread }) => (
    <Suspense fallback={null}>
      <LazyWorkerThreadPanel
        threads={threads}
        sessionId={sessionId}
        variant={variant}
        selectedThreadId={selectedThreadId}
        onOpenThread={onOpenThread}
      />
    </Suspense>
  ),
  // 会话卡片内容：宿主渲染专属卡并处理回传、导航与 i18n；身份一律读 `content.kind`。
  conversationCardContent: renderConversationCardContent,
  messageCodeBlock: ({ language, code, isStreaming }) =>
    language === 'echarts' ? <FeatureChart code={code} isStreaming={isStreaming} /> : null,
  // 单消息渲染错误边界（含 staleModuleRecovery 自愈耦合，留宿主）。
  renderMessageBoundary: ({ message, children }) => (
    <RenderErrorBoundary
      scope="chat-message"
      resetKeys={[message]}
      selfHeal={renderErrorSelfHealPort}
      fallback={(error, reset) => (
        <ChatMessageRenderFailureAlert
          error={error}
          onRetry={reset}
          degradedText={extractMessageText(message)}
        />
      )}
    >
      {children}
      <ReviewAfterMessage messageId={message.id} />
    </RenderErrorBoundary>
  ),
  // 回答末尾的本轮改动卡（项目会话）：改了哪些文件、各增删多少行，展开看差异、点开进项目舞台；不带回推。
  messageFileChangeSummary: ({ message, onOpenEntry, onReviewEntries }) => (
    <MessageFileChangeSummary
      message={message}
      onOpenEntry={onOpenEntry}
      onReviewEntries={onReviewEntries}
    />
  ),
  // 运行中那一行的执行体标记（替换槽）：画 Velar 帆标。
  runningRuntimeMark: () => <DesktopSailMark variant="running" />,
}
