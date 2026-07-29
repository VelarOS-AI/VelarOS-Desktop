import { lazy, Suspense } from 'react'
import type { ConversationRenderSlots, UserActionResolution } from '@velaros-ai/ui/conversation'

import { GoalDockCard, WorkspaceAutoApprovalNoticeCard } from '@components/business/session'
import { MessageFileChangeSummary } from '@components/chat/conversation/files/MessageFileChangeSummary'
import { AskUserCarousel } from '@components/chat/conversation/tools/AskUserCarousel'
import { BrowserScreenshotGroup } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import { CapabilityAutoApprovalNoticeCard } from '@components/chat/conversation/tools/CapabilityAutoApprovalNoticeCard'
import { FlaggedTaskSuggestionCard } from '@components/chat/conversation/tools/FlaggedTaskSuggestionCard'
import { ScheduledTaskProposalCard } from '@components/chat/conversation/tools/ScheduledTaskProposalCard'
import { SystemToolInstallSuggestionCard } from '@components/chat/conversation/tools/SystemToolInstallSuggestionCard'
import { UserActionCard } from '@components/chat/conversation/tools/UserActionCard'
import { shouldRenderUserActionCard } from '@components/chat/conversation/tools/userActionCardVisibility'
import {
  ChatMessageRenderFailureAlert,
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@components/shell/RenderErrorBoundary'
import {
  HandoffSuggestionCardIdPrefix,
  type HandoffSuggestionResolveEventDetail,
  HandoffSuggestionResolveEventName,
} from '@hooks/chat/runtime/hooks/useChat/handoffSuggestion.pure'
import type { ChatMessageRunMarker } from '@hooks/chat/runtime/models/chatTypes'

import {
  restoreConversationBlockForProduct,
  restoreConversationMessageForProduct,
  restoreConversationWorkerThreadForProduct,
} from './projectProductConversationForUi'

const LazyWorkerThreadPanel = lazy(async () =>
  import('@components/chat/conversation/worker-threads/WorkerThreadPanel').then((module) => ({
    default: module.WorkerThreadPanel,
  }))
)

/**
 * desktop 侧的会话 render-slot 实现：把 conversation-ui 管线的注入面绑到宿主专属黑名单卡件 + viewmodel 容器。
 * 在 `I18nProvider` 处经 `ConversationRenderSlotsProvider` 注入，包内分发器（`MessageContentBlock` /
 * `AssistantMessageBubble` / `ChatConversationPane`）因此不再硬 import 这些宿主件。
 */
export const desktopConversationRenderSlots: ConversationRenderSlots = {
  capabilityAutoApprovalNotice: ({ block }) => <CapabilityAutoApprovalNoticeCard block={block} />,
  scheduledTaskProposal: ({ block, consumed, onConsumed }) => (
    <ScheduledTaskProposalCard block={block} consumed={consumed} onConsumed={onConsumed} />
  ),
  flaggedTaskSuggestion: ({ block, sessionId }) => (
    <FlaggedTaskSuggestionCard block={block} sessionId={sessionId} />
  ),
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
  // block-dispatch viewmodel 容器 slot（pass-3b2）：包内 MessageContentBlock 分发到这些宿主薄容器。
  systemToolInstall: ({ block }) => <SystemToolInstallSuggestionCard block={block} />,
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
    activeUserActionCardIds,
    onActionComplete,
    onOpenArtifact,
  }) =>
    shouldRenderUserActionCard(block.card, sessionId, activeUserActionCardIds) ? (
      <UserActionCard
        block={block}
        sessionId={sessionId}
        disabled={disabled}
        onActionComplete={onActionComplete}
        onOpenArtifact={onOpenArtifact}
      />
    ) : null,
  // 顶栏坞项内容（pass-4 収口）：宿主渲染专属卡并在此处理其宿主耦合（wizard 分发 / handoff 事件 /
  // 权限页导航 useNavigate / i18n）。
  stickyDockItemContent: (content) => {
    switch (content.kind) {
      case 'user-action-card': {
        const dockBlock = { type: 'user-action-card' as const, card: content.card }
        if (content.card.form?.presentation === 'wizard')
          return (
            <AskUserCarousel
              block={dockBlock}
              sessionId={content.sessionId}
              onDismiss={content.onDismiss}
            />
          )

        // 转交建议卡是渲染层自有卡（非模型产出），点击经 CustomEvent 回传给 useChatHandoffSuggestion 解析。
        const isHandoffCard = content.itemId.startsWith(HandoffSuggestionCardIdPrefix)
        const onHandoffActionComplete = isHandoffCard
          ? (resolution: UserActionResolution): void => {
              window.dispatchEvent(
                new CustomEvent<HandoffSuggestionResolveEventDetail>(
                  HandoffSuggestionResolveEventName,
                  {
                    detail: {
                      sessionId: content.sessionId,
                      cardId: content.card.id,
                      approved: resolution.approved && resolution.actionKind === 'acknowledge',
                    },
                  }
                )
              )
            }
          : undefined

        return (
          <UserActionCard
            block={dockBlock}
            sessionId={content.sessionId}
            onActionComplete={onHandoffActionComplete}
            onDismiss={content.onDismiss}
            onOpenArtifact={content.onOpenArtifact}
          />
        )
      }
      case 'workspace-auto-approval':
        return (
          <WorkspaceAutoApprovalNoticeCard notice={content.notice} onDismiss={content.onDismiss} />
        )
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
    }
  },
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
  // 窄投影 runMarker 在装配点 cast 回宿主全型：运行时对象是完整 ChatMessageRunMarker（超型），
  // MessageFileChangeSummary 的 viewmodel 读全型 workspaceCheckpointDiff。
  messageFileChangeSummary: ({ runMarker, message, ...rest }) => (
    <MessageFileChangeSummary
      {...rest}
      message={restoreConversationMessageForProduct(message)}
      runMarker={runMarker as Nullable<ChatMessageRunMarker>}
    />
  ),
}
