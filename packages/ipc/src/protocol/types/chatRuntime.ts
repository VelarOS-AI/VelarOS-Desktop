import type { ErrorCode, ErrorContext } from '@velaros-ai/velaros/core/error'

import type { TeamExecutionPhase } from './team'

export interface StreamPhasePayload {
  kind: 'phase'
  teamPhase: TeamExecutionPhase
  /** 仅已接受的真实交互回答置位；模型继续输出不代表用户已经回答。 */
  interactionResolved?: true
}

type ChatContextUsageAccountingSource =
  | 'provider'
  | 'provider-count'
  | 'gateway-cost'
  | 'local-estimate'

type ChatContextUsageAccountingConfidence = 'high' | 'medium' | 'low'

export interface StreamUsageTelemetryPayload {
  kind: 'usage-telemetry'
  /** 单次模型请求身份；恢复或补齐用量沿用同一身份。 */
  requestId: string
  /** 辅助请求参与用量账，当前聊天的缓存比例只计算主线请求。 */
  scope?: 'chat' | 'auxiliary'
  /** 已报告、尚在请求中或供应方缺失；缺失不等于零。 */
  coverage?: 'known' | 'unknown' | 'inflight'
  turn: Nullable<number>
  provider?: LooseOptional<string>
  model: string
  inputTokens: Nullable<number>
  outputTokens: Nullable<number>
  visibleOutputTokens?: LooseOptional<number>
  totalTokens: Nullable<number>
  reasoningTokens: Nullable<number>
  cachedInputTokens?: LooseOptional<number>
  cacheReadInputTokens?: LooseOptional<number>
  cacheWriteInputTokens?: LooseOptional<number>
  costUsd?: LooseOptional<number>
  /** provider finish/finish-step 上报的结束原因(截断/异常关流诊断的唯一持久化出口)。 */
  finishReasons?: LooseOptional<string[]>
  rawFinishReasons?: LooseOptional<string[]>
  source: ChatContextUsageAccountingSource
  confidence: ChatContextUsageAccountingConfidence
  timestamp: number
}

/**
 * 一次模型请求的上下文占用：供应方报告的输入 token 对模型可用输入窗口的比例。
 * 名字里的 estimate 沿用事件名；数是供应方计量的，不是本地估算。
 */
export interface StreamContextUsageEstimatePayload {
  kind: 'context-usage-estimate'
  turn: Nullable<number>
  model: string
  /** 供应方报告的这次请求的输入 token。 */
  estimatedTokens: number
  contextWindow: number
  /** 容量尚未由模型目录或服务商确认，分母为当前试探预算。 */
  contextWindowEstimated?: boolean
  /** 扣除输出预留与安全余量后的可用输入窗口；占用百分比以它为分母。 */
  usableContextWindow: number
  reservedOutputTokens: number
  percent: number
  timestamp: number
}

export interface StreamTurnStartPayload {
  kind: 'turn-start'
  turn: number
}

export interface StreamTurnEndPayload {
  kind: 'turn-end'
  turn: number
}

export interface StreamReconnectingPayload {
  kind: 'reconnecting'
  retry?: { at: number; rateLimited: boolean }
  attempt: number
  maxAttempts?: LooseOptional<number>
}

export interface StreamDonePayload {
  kind: 'done'
  message?: string
  goalStatus?: 'active' | 'paused' | 'complete' | 'blocked' | 'cancelled' | 'removed'
}

/** 运行中输入已从接收队列进入本轮历史，身份沿用用户消息。 */
interface StreamInputAppliedPayload {
  kind: 'input-applied'
  inputId: string
}

export interface StreamAbortedPayload {
  kind: 'aborted'
  message: string
  executionId?: string
  code?: ErrorCode
}

export interface StreamErrorPayload {
  kind: 'error'
  message: string
  code?: ErrorCode
  context?: ErrorContext
}

/** 等卡片上的回答；卡片本身由交互卡通知画在运行消息里，这里只给状态与请求身份。 */
export interface StreamAwaitingConfirmationPayload {
  confirmationId?: string
  kind: 'awaiting-confirmation'
  executionId: string
  confirmationMessage: string
}

export interface StreamAwaitingInputPayload {
  kind: 'awaiting-input'
  executionId: string
  question: string
}

export type StreamStatePayload =
  | { kind: 'context-compacted'; timestamp: number }
  | StreamInputAppliedPayload
  | StreamPhasePayload
  | StreamUsageTelemetryPayload
  | StreamContextUsageEstimatePayload
  | StreamTurnStartPayload
  | StreamTurnEndPayload
  | StreamReconnectingPayload
  | StreamDonePayload
  | StreamAbortedPayload
  | StreamErrorPayload
  | StreamAwaitingConfirmationPayload
  | StreamAwaitingInputPayload

export type StreamStateKind = StreamStatePayload['kind']
