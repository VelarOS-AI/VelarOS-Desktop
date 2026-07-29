import { lazy, type ReactElement, Suspense } from 'react'
import type {
  ConversationCodeBlockSlotProps,
  ConversationMarkdownSlotProps,
  ConversationRenderSlots,
  UserActionResolution,
} from '@velaros-ai/ui/conversation'

import type {
  ModShellCodeBlockSlotProps,
  ModShellMarkdownSlotProps,
  ModShellSlotId,
  ModShellSlotPropsById,
} from '@velaros/ipc'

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
import { readShellSlotComponent } from '@features/shell/contributions'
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
 * **两格替换槽的挂载点**（蓝图 §十 10.5 铁律4「开面后挂载即成」）。
 *
 * 包侧 `ConversationRenderSlots` 的 `messageMarkdown` / `messageCodeBlock` 是**替换槽**：
 * 返回 `null` = 官方件逐字节原行为，返回元素 = 整块交给 mod。宿主在这里做的唯一判定是
 * 「这一格现在有没有一个**能同步渲染**的替换件」——
 *
 *  - 没人替换 / 模块还没装载完 / 装载失败 → `null` → 官方件（**永远不是空白**）；
 *  - 有货 → 直接渲染，props 按 `ModShellSlotPropsById` 契约传；
 *  - 替换件 render 抛错 → 包侧 `ReplaceableRenderSlot` 的错误边界接住，同样回落官方件。
 *
 * 刻意**不用 `ShellSlotOutlet`**：那一式要求官方件当 children 传进来，而这两格的官方件住
 * `@velaros-ai/ui` 包内，宿主根本构造不出来。把 `null` 当 children 传进去会把「崩溃回落官方」
 * 变成「崩溃回落空白」——正是铁律3 要禁的失败方向。
 */
function renderShellSlotReplacement<TSlot extends ModShellSlotId>(
  slotId: TSlot,
  props: ModShellSlotPropsById[TSlot]
): Nullable<ReactElement> {
  const Replacement = readShellSlotComponent(slotId)
  return Replacement ? <Replacement {...props} /> : null
}

/**
 * ui 侧槽位 props ≡ ipc 侧槽位契约 —— **编译期对齐**。
 *
 * 两份形状分别是「包的注入面」与「壳对 mod 的 API」，各自独立演进；一旦谁多一个字段、谁改一次
 * 类型，替换件拿到的入参就和它按契约写的不是一回事。双向可赋值断言把这件事变成 typecheck 红，
 * 而不是真机上一个读不到字段的 mod。
 */
type MutuallyAssignable<TLeft, TRight> = [TLeft] extends [TRight]
  ? [TRight] extends [TLeft]
    ? true
    : never
  : never

export const ConversationSlotPropsAlignedWithModContract: readonly [
  MutuallyAssignable<ConversationMarkdownSlotProps, ModShellMarkdownSlotProps>,
  MutuallyAssignable<ConversationCodeBlockSlotProps, ModShellCodeBlockSlotProps>,
] = [true, true]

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
  // 两格**替换槽**（`ShellSlotHostMounts`）：见 renderShellSlotReplacement 的三条失败方向。
  messageMarkdown: (props) => renderShellSlotReplacement('message.markdown', props),
  messageCodeBlock: (props) => renderShellSlotReplacement('message.codeBlock', props),
}
