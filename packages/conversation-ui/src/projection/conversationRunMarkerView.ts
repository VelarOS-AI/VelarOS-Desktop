import type { StreamTurnContextPayload } from '@velaros/core/types'

/**
 * `ConversationRunMarkerView` — 消息运行标记的**渲染切片投影**（MessageStatusMarker / 气泡状态角标消费）。
 *
 * §12.8：只承载渲染读取的字段（status/detail/turnCount/turnKind），不整桶宿主 `ChatMessageRunMarker`
 * （goalMode / workspaceCheckpointDiff / timestamp 等运行态字段留宿主）。status/turnKind 值域镜像宿主枚举。
 */
export type ConversationRunMarkerStatus =
  | 'completed'
  | 'aborted'
  | 'failed'
  | 'awaiting-confirmation'
  | 'awaiting-input'

export type ConversationRunMarkerTurnKind = 'turn' | 'totalTurns'

export interface ConversationRunMarkerView {
  status: ConversationRunMarkerStatus
  detail: Nullable<string>
  turnCount: Nullable<number>
  turnKind: Nullable<ConversationRunMarkerTurnKind>
}

/**
 * `ConversationTurnContextView` — 回合上下文的**渲染切片投影**（成本估算 messageCostEstimate 消费）。
 *
 * §12.8：只承载成本估算读取的字段（turn/timestamp/roleRuntimeModel），不整桶宿主
 * `ChatTurnContextSnapshot`（systemPrompt / promptSegments / messages 等重字段留宿主）。
 */
export interface ConversationTurnContextView {
  turn: number
  timestamp: number
  roleRuntimeModel: StreamTurnContextPayload['roleRuntimeModel']
}
