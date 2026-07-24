import { lazy, Suspense } from 'react'

import type { ConversationRenderSlots } from '@velaros/conversation-ui'

import { MessageFileChangeSummary } from '@components/chat/conversation/files/MessageFileChangeSummary'
import { AskUserCarousel } from '@components/chat/conversation/tools/AskUserCarousel'
import { BrowserScreenshotGroup } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import { CapabilityAutoApprovalNoticeCard } from '@components/chat/conversation/tools/CapabilityAutoApprovalNoticeCard'
import { FlaggedTaskSuggestionCard } from '@components/chat/conversation/tools/FlaggedTaskSuggestionCard'
import { ScheduledTaskProposalCard } from '@components/chat/conversation/tools/ScheduledTaskProposalCard'
import { SystemToolInstallSuggestionCard } from '@components/chat/conversation/tools/SystemToolInstallSuggestionCard'
import { UserActionCard } from '@components/chat/conversation/tools/UserActionCard'
import { shouldRenderUserActionCard } from '@components/chat/conversation/tools/userActionCardVisibility'
import type { ChatMessageRunMarker } from '@hooks/chat/runtime/models/chatTypes'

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
      blocks={blocks}
      displayMode={displayMode}
      sessionId={sessionId}
    />
  ),
  workerThreadPanel: ({ threads, sessionId, variant, selectedThreadId, onOpenThread }) => (
    <Suspense fallback={null}>
      <LazyWorkerThreadPanel
        // ConversationWorkerThread 投影镜像宿主 ChatWorkerThread（结构等价），bridge 回面板零丢失、无强转。
        threads={threads}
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
  // 窄投影 runMarker 在装配点 cast 回宿主全型：运行时对象是完整 ChatMessageRunMarker（超型），
  // MessageFileChangeSummary 的 viewmodel 读全型 workspaceCheckpointDiff。
  messageFileChangeSummary: ({ runMarker, ...rest }) => (
    <MessageFileChangeSummary {...rest} runMarker={runMarker as Nullable<ChatMessageRunMarker>} />
  ),
}
