import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { ChatMessage, ChatProviderId, WorkspaceRootEntry } from '@velaros/core/types'

import type { ConversationWorkerThread } from './conversationWorkerThread'

/**
 * `ConversationView` — 宿主 `ChatConversationState` 的**渲染切片投影**（会话壳 `ChatConversationPane`，
 * 批 5 步 5 収口件消费）。
 *
 * §12.8「按域投影非整桶透传」：本投影只承载**渲染直接消费**的字段（消息流 / worker 线程 / 流式旗标 /
 * 工作区根 / 计费模型 / 分页），全部经 `@velaros/core` 基元 + `ConversationWorkerThread` 表达。
 * `ChatConversationState` 的运行态编排字段（`runtime: ChatRuntimeState` 状态机 / `messageRunMarkers` /
 * `turnContexts`）是深宿主运行态模型（chatTypes.ts 本地类型，非 core），**不整桶拉进包**——步 5 壳収口
 * 迁入时按壳的实际读取面在此边界补投影或端口化。desktop 边界 `toConversationView` 从权威源装配本投影，
 * WS2 权威搬迁后只改边界映射。
 */
export interface ConversationView {
  sessionId: string
  activeMemberSessionId: string
  space: WorkspaceSpaceKind
  messages: ChatMessage[]
  queuedMessages?: ChatMessage[]
  workerThreads?: ConversationWorkerThread[]
  isStreaming: boolean
  streamingAssistantMessageId?: string
  hasStreamingThinkingBlock: boolean
  liveTraceSummary?: string
  runningLabel: string
  activeWorkspaceRoot?: LooseOptional<string>
  workspaceSourceRoot?: LooseOptional<string>
  workspaceRoots?: WorkspaceRootEntry[]
  billingModel?: LooseOptional<{
    provider: ChatProviderId
    model: string
  }>
  /** 是否还有更早的消息可以加载（分页） */
  hasOlderMessages?: boolean
  /** 正在加载更早消息 */
  isLoadingOlderMessages?: boolean
  /** 触发向上翻页加载 */
  onLoadOlderMessages?: () => void
}
