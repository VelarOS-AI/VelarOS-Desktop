import { lazy, Suspense } from 'react'

import type { ConversationRenderSlots } from '@velaros/conversation-ui'

import { BrowserScreenshotGroup } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import { CapabilityAutoApprovalNoticeCard } from '@components/chat/conversation/tools/CapabilityAutoApprovalNoticeCard'
import { FlaggedTaskSuggestionCard } from '@components/chat/conversation/tools/FlaggedTaskSuggestionCard'
import { ScheduledTaskProposalCard } from '@components/chat/conversation/tools/ScheduledTaskProposalCard'

const LazyWorkerThreadPanel = lazy(async () =>
  import('@components/chat/conversation/worker-threads/WorkerThreadPanel').then((module) => ({
    default: module.WorkerThreadPanel,
  }))
)

/**
 * desktop 侧的会话 render-slot 实现：把 conversation-ui 管线的注入面绑到宿主专属黑名单卡件。
 * 在 `I18nProvider` 处经 `ConversationRenderSlotsProvider` 注入，管线组件（`MessageContentBlock`
 * / `AssistantMessageBubble` / `ChatConversationPane`）因此不再硬 import 这些组件。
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
}
