import type { ErrorCode, ErrorContext } from '@velaros-ai/velaros/core/error'

import type { TeamExecutionPhase } from './team'

export interface StreamPhasePayload {
  kind: 'phase'
  teamPhase: TeamExecutionPhase
  /** 仅已接受的真实交互回答置位；模型继续输出不代表用户已经回答。 */
  interactionResolved?: true
  /** 任务预算等待独立于网络重试；普通 phase 到达即清除。 */
  modelWait?: { retryAt: number; message: string }
}

type ChatContextUsageAccountingSource =
  'provider' | 'provider-count' | 'gateway-cost' | 'local-estimate'

type ChatContextUsageAccountingConfidence = 'high' | 'medium' | 'low'

export interface StreamUsageTelemetryPayload {
  kind: 'usage-telemetry'
  /** 单次模型请求身份；恢复或补齐用量沿用同一身份。旧日志可缺省。 */
  requestId?: string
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
  attempt: number
  maxAttempts?: LooseOptional<number>
  message?: LooseOptional<string>
}

export interface StreamDonePayload {
  kind: 'done'
  message?: string
  goalStatus?: 'active' | 'paused' | 'complete' | 'blocked' | 'cancelled' | 'removed'
}

export interface StreamVerificationPayload {
  kind: 'verification'
  completed: boolean
  verified: boolean
  scope?: string
  checkedAt?: string
  checks: readonly StreamVerificationCheck[]
}

/** 持久证据身份与当前产物版本随完成核查进入桌面恢复日志。 */
interface StreamVerificationReference {
  readonly sessionId: string
  readonly id: string
}

interface StreamVerificationCheck {
  readonly label: string
  readonly status: 'passed' | 'failed' | 'unknown'
  readonly complete?: boolean
  readonly id?: string
  readonly scope?: string
  readonly checkedAt?: string
  readonly verifierId?: string
  readonly verifierVersion?: string
  readonly evidenceRefs?: readonly StreamVerificationReference[]
  readonly proofRef?: StreamVerificationReference
  readonly reusedFrom?: StreamVerificationReference
  readonly applicability?: 'current' | 'historical' | 'unknown'
  readonly requirement?: {
    readonly id: string
    readonly label: string
    readonly artifacts: readonly string[]
    readonly sourceRefs: readonly StreamVerificationReference[]
  }
  readonly artifact?: {
    readonly identity: string
    readonly revision?: string
    readonly contentHash?: string
  }
  readonly artifacts?: ReadonlyArray<{
    readonly identity: string
    readonly revision?: string
    readonly contentHash: string
  }>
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

export type ChatRuntimeEvent =
  | StreamInputAppliedPayload
  | StreamPhasePayload
  | StreamUsageTelemetryPayload
  | StreamContextUsageEstimatePayload
  | StreamTurnStartPayload
  | StreamTurnEndPayload
  | StreamReconnectingPayload
  | StreamDonePayload
  | StreamVerificationPayload
  | StreamAbortedPayload
  | StreamErrorPayload
  | StreamAwaitingConfirmationPayload
  | StreamAwaitingInputPayload

export type StreamStateKind = ChatRuntimeEvent['kind']
export type StreamStatePayload = ChatRuntimeEvent

/**
 * Stream 终态 runtime kind 注册表。
 * 新增/修改 ChatRuntimeEvent 时须同步主进程恢复日志的校验（`src/main/domain/rules/StreamingRules.ts`）
 * 与渲染端的状态 reducer（`chatStreamRuntimeState.ts`）。
 */
export const TERMINAL_STREAM_RUNTIME_STATE_KINDS = [
  'done',
  'aborted',
  'error',
] as const satisfies readonly StreamStateKind[]

export type TerminalStreamRuntimeStateKind = (typeof TERMINAL_STREAM_RUNTIME_STATE_KINDS)[number]

/** 契约测试与 bridge exhaustive switch 用的完整 kind 列表。 */
export const ALL_STREAM_RUNTIME_STATE_KINDS = [
  'input-applied',
  'phase',
  'usage-telemetry',
  'context-usage-estimate',
  'turn-start',
  'turn-end',
  'reconnecting',
  'done',
  'verification',
  'aborted',
  'error',
  'awaiting-confirmation',
  'awaiting-input',
] as const satisfies readonly StreamStateKind[]
