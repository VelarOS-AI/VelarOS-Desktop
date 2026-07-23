import { lazy, Suspense } from 'react'

import type { ConversationRenderSlots } from '@velaros/conversation-ui'

import { BrowserScreenshotGroup } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import { CapabilityAutoApprovalNoticeCard } from '@components/chat/conversation/tools/CapabilityAutoApprovalNoticeCard'
import { FlaggedTaskSuggestionCard } from '@components/chat/conversation/tools/FlaggedTaskSuggestionCard'
import { ScheduledTaskProposalCard } from '@components/chat/conversation/tools/ScheduledTaskProposalCard'
import type { ChatWorkerThread } from '@hooks/chat/runtime/models/chatTypes'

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
        // slot 边界只承载 threadId 句柄；此处 bridge 回宿主完整 ChatWorkerThread（单向可比较）。
        threads={threads as ChatWorkerThread[]}
        sessionId={sessionId}
        variant={variant}
        selectedThreadId={selectedThreadId}
        onOpenThread={onOpenThread}
      />
    </Suspense>
  ),
}
