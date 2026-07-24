import { createContext, type ReactElement, type ReactNode, useContext } from 'react'

import type { ChatMessage, ContentBlock, UserActionCardResult } from '@velaros/core/types'

import type { FileChangeSummaryListEntry } from '../cards/FileChangeSummaryList'
import type { ConversationRunMarkerView } from '../projection'
import type { ConversationWorkerThread } from '../projection/conversationWorkerThread'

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
    threads: ConversationWorkerThread[]
    sessionId: string
    variant?: ConversationWorkerThreadVariant
    selectedThreadId?: Nullable<string>
    onOpenThread?: (threadId: string) => void
  }) => Nullable<ReactElement>
  /**
   * 单块内容分发器（宿主 `MessageContentBlock`）——**过渡件**：blocks pass-3b1 让 AssistantMessageSegments
   * 经此 slot 分发单块渲染，避免硬 import 宿主的 markdown/tool/卡片分发树。分发器本体（MessageContentBlock +
   * MessageMarkdownBlocks）在 3b2 入包后本 slot 退役，届时 AssistantMessageSegments 直接消费包内分发器。
   * runMarker 走窄投影 `ConversationRunMarkerView`；宿主 slot 实现内 cast 回全型（运行时对象是全的,安全）。
   */
  messageContentBlock: (props: {
    block: ContentBlock
    isStreaming: boolean
    autoCollapseThinking?: boolean
    animateStreamingText: boolean
    sessionId: string
    messageId: string
    runMarker?: Nullable<ConversationRunMarkerView>
    planUpdateIndex?: number
    blockIndex?: number
    formatPathForDisplay?: (path: string) => string
    onOpenBrowserLink?: (url: string) => void | Promise<void>
    onOpenWorkspacePath?: (path: string) => unknown
    activeUserActionCardIds?: readonly string[]
    onResolveUserActionCard?: (request: UserActionCardResult) => void | Promise<void>
    consumedScheduledTaskProposalIds?: ReadonlySet<string>
    onScheduledTaskProposalConsumed?: (proposalId: string) => void
    onTranslateThinkingBlock?: (request: {
      messageId: string
      blockIndex: number
      text: string
    }) => Promise<void>
  }) => Nullable<ReactElement>
  /**
   * 消息文件变更汇总（宿主 `MessageFileChangeSummary`，**永久** slot）——viewmodel 触达 rendererIpc
   * （文件预览/回滚）留宿主。runMarker 走窄投影，宿主实现内读全型 workspaceCheckpointDiff。
   */
  messageFileChangeSummary: (props: {
    message: ChatMessage
    runMarker?: Nullable<ConversationRunMarkerView>
    sessionId: string
    formatPathForDisplay?: (path: string) => string
    onOpenEntry?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
    onReviewEntries?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  }) => Nullable<ReactElement>
}

/** 浏览器截图组展示模式（渲染侧单源，desktop 组件消费此定义）。 */
export type BrowserScreenshotDisplayMode = 'original' | 'model-debug'

export type ConversationWorkerThreadVariant = 'default' | 'side'

const defaultConversationRenderSlots: ConversationRenderSlots = {
  capabilityAutoApprovalNotice: () => null,
  scheduledTaskProposal: () => null,
  flaggedTaskSuggestion: () => null,
  browserScreenshotGroup: () => null,
  workerThreadPanel: () => null,
  messageContentBlock: () => null,
  messageFileChangeSummary: () => null,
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
