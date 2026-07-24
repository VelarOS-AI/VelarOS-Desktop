import { lazy, Suspense } from 'react'

import type { ConversationRenderSlots } from '@velaros/conversation-ui'

import { MessageFileChangeSummary } from '@components/chat/conversation/files/MessageFileChangeSummary'
import { MessageContentBlock } from '@components/chat/conversation/markdown/MessageContentBlock'
import { BrowserScreenshotGroup } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import { CapabilityAutoApprovalNoticeCard } from '@components/chat/conversation/tools/CapabilityAutoApprovalNoticeCard'
import { FlaggedTaskSuggestionCard } from '@components/chat/conversation/tools/FlaggedTaskSuggestionCard'
import { ScheduledTaskProposalCard } from '@components/chat/conversation/tools/ScheduledTaskProposalCard'
import type { ChatMessageRunMarker } from '@hooks/chat/runtime/models/chatTypes'

const LazyWorkerThreadPanel = lazy(async () =>
  import('@components/chat/conversation/worker-threads/WorkerThreadPanel').then((module) => ({
    default: module.WorkerThreadPanel,
  }))
)

/**
 * desktop 侧的会话 render-slot 实现：把 conversation-ui 管线的注入面绑到宿主专属黑名单卡件 + 分发器。
 * 在 `I18nProvider` 处经 `ConversationRenderSlotsProvider` 注入，管线组件（`AssistantMessageBubble` /
 * `ChatConversationPane`）因此不再硬 import 这些组件。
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
  // 过渡分发器 slot（3b2 分发器入包后退役）。窄投影 runMarker 在装配点 cast 回宿主全型：
  // 运行时对象是完整 ChatMessageRunMarker（超型），宿主 MessageContentBlock 的 memo 比较器需读
  // timestamp/workspaceCheckpointDiff（areRunMarkersEqual），故装配点单步 as 回全型（安全）。
  messageContentBlock: ({ runMarker, ...rest }) => (
    <MessageContentBlock {...rest} runMarker={runMarker as Nullable<ChatMessageRunMarker>} />
  ),
  messageFileChangeSummary: ({ runMarker, ...rest }) => (
    <MessageFileChangeSummary {...rest} runMarker={runMarker as Nullable<ChatMessageRunMarker>} />
  ),
}
