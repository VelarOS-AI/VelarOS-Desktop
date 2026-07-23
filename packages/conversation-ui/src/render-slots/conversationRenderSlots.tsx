import { createContext, type ReactElement, type ReactNode, useContext } from 'react'

import type { ContentBlock } from '@velaros/core/types'

/**
 * 会话渲染 render-slot 契约（§12.9 封闭）：**有限具名集合**，非任意 children 洞。
 *
 * 管线组件（`MessageContentBlock` / `AssistantMessageBubble`）不硬 import 宿主专属的黑名单卡件
 * （能力自动批准 / 定时任务提案 / 旗标任务建议 / 浏览器截图组），而是经此注入面消费——每个 slot
 * 是一个具名、带类型 props 的渲染函数。宿主在装配点提供实现（`desktopConversationRenderSlots`）。
 * 缺注入时各 slot 默认渲染 `null`（这些卡是渲染增强，缺失即不显示，不影响正文），宿主装配后即生效。
 */
export interface ConversationRenderSlots {
  capabilityAutoApprovalNotice: (props: {
    block: Extract<ContentBlock, { type: 'capability-auto-approval' }>
  }) => Nullable<ReactElement>
  scheduledTaskProposal: (props: {
    block: Extract<ContentBlock, { type: 'scheduled-task-proposal' }>
    consumed: boolean
    onConsumed?: (proposalId: string) => void
  }) => Nullable<ReactElement>
  flaggedTaskSuggestion: (props: {
    block: Extract<ContentBlock, { type: 'flagged-task' }>
    sessionId: string
  }) => Nullable<ReactElement>
  browserScreenshotGroup: (props: {
    blocks: ContentBlock[]
    displayMode: BrowserScreenshotDisplayMode
    sessionId: string
  }) => Nullable<ReactElement>
  workerThreadPanel: (props: {
    threads: readonly ConversationWorkerThreadHandle[]
    sessionId: string
    variant?: ConversationWorkerThreadVariant
    selectedThreadId?: Nullable<string>
    onOpenThread?: (threadId: string) => void
  }) => Nullable<ReactElement>
}

/** 浏览器截图组展示模式（渲染侧单源，desktop 组件消费此定义）。 */
export type BrowserScreenshotDisplayMode = 'original' | 'model-debug'

export type ConversationWorkerThreadVariant = 'default' | 'side'

/**
 * 子 agent 线程在 render-slot 边界只需一个可识别句柄（`threadId` 用于分组/键）；完整
 * `ChatWorkerThread`（宿主状态半壁类型）由 desktop slot 实现在边界处 bridge 回。
 * 完整投影随 worker-thread 子系统在步骤 5 迁移时解决。
 */
export interface ConversationWorkerThreadHandle {
  threadId: string
}

const defaultConversationRenderSlots: ConversationRenderSlots = {
  capabilityAutoApprovalNotice: () => null,
  scheduledTaskProposal: () => null,
  flaggedTaskSuggestion: () => null,
  browserScreenshotGroup: () => null,
  workerThreadPanel: () => null,
}

const ConversationRenderSlotsContext = createContext<ConversationRenderSlots>(
  defaultConversationRenderSlots
)

export function ConversationRenderSlotsProvider({
  slots,
  children,
}: {
  slots: ConversationRenderSlots
  children: ReactNode
}): ReactElement {
  return (
    <ConversationRenderSlotsContext.Provider value={slots}>
      {children}
    </ConversationRenderSlotsContext.Provider>
  )
}

export function useConversationRenderSlots(): ConversationRenderSlots {
  return useContext(ConversationRenderSlotsContext)
}
