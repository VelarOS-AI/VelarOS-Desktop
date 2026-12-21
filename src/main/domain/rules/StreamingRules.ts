import {
  type ChatStreamEvent,
  type ChatStreamSnapshotItem,
  type StreamStatePayload,
} from '@velaros/ipc/protocol'
import { z } from 'zod'

import { isPlainObject } from '@velaros-ai/velaros/core'
import type { AppError } from '@velaros-ai/velaros/core/error'
import type { SerializedError } from '@velaros-ai/velaros/core/error'

import { userFacingError } from '@shared/UserFacingError'

/** 当前恢复日志只接受完整的协议载荷；事件种类与必填字段在边界一起校验。 */
const SerializedErrorSchema: z.ZodType<SerializedError> = z.object({
  code: z.string(),
  message: z.string(),
  context: z.record(z.string(), z.unknown()).optional(),
})

const StreamStatePayloadSchema: z.ZodType<StreamStatePayload> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('context-compacted'), timestamp: z.number() }),
  z.object({ kind: z.literal('input-applied'), inputId: z.string() }),
  z.object({
    kind: z.literal('phase'),
    teamPhase: z.string(),
    interactionResolved: z.literal(true).optional(),
  }),
  z.object({
    kind: z.literal('usage-telemetry'),
    requestId: z.string(),
    scope: z.enum(['chat', 'auxiliary']).optional(),
    coverage: z.enum(['known', 'unknown', 'inflight']).optional(),
    turn: z.number().nullable(),
    provider: z.string().nullish(),
    model: z.string(),
    inputTokens: z.number().nullable(),
    outputTokens: z.number().nullable(),
    visibleOutputTokens: z.number().nullish(),
    totalTokens: z.number().nullable(),
    reasoningTokens: z.number().nullable(),
    cachedInputTokens: z.number().nullish(),
    cacheReadInputTokens: z.number().nullish(),
    cacheWriteInputTokens: z.number().nullish(),
    costUsd: z.number().nullish(),
    finishReasons: z.array(z.string()).nullish(),
    rawFinishReasons: z.array(z.string()).nullish(),
    source: z.enum(['provider', 'provider-count', 'gateway-cost', 'local-estimate']),
    confidence: z.enum(['high', 'medium', 'low']),
    timestamp: z.number(),
  }),
  z.object({
    kind: z.literal('context-usage-estimate'),
    turn: z.number().nullable(),
    model: z.string(),
    estimatedTokens: z.number(),
    contextWindow: z.number(),
    contextWindowEstimated: z.boolean().optional(),
    usableContextWindow: z.number(),
    reservedOutputTokens: z.number(),
    percent: z.number(),
    timestamp: z.number(),
  }),
  z.object({ kind: z.literal('turn-start'), turn: z.number() }),
  z.object({ kind: z.literal('turn-end'), turn: z.number() }),
  z.object({
    kind: z.literal('reconnecting'),
    retry: z.object({ at: z.number().int().positive(), rateLimited: z.boolean() }).optional(),
    attempt: z.number(),
    maxAttempts: z.number().nullish(),
  }),
  z.object({
    kind: z.literal('done'),
    message: z.string().optional(),
    goalStatus: z
      .enum(['active', 'paused', 'complete', 'blocked', 'cancelled', 'removed'])
      .optional(),
  }),
  z.object({
    kind: z.literal('aborted'),
    message: z.string(),
    executionId: z.string().optional(),
    code: z.string().optional(),
  }),
  z.object({
    kind: z.literal('error'),
    message: z.string(),
    code: z.string().optional(),
    context: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    kind: z.literal('awaiting-confirmation'),
    confirmationId: z.string().optional(),
    executionId: z.string(),
    confirmationMessage: z.string(),
  }),
  z.object({
    kind: z.literal('awaiting-input'),
    executionId: z.string(),
    question: z.string(),
  }),
])

/** 按协议事件类型校验恢复日志中的结构化事件。 */
const ChatStreamEventSchema: z.ZodType<ChatStreamEvent> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('state'), payload: StreamStatePayloadSchema }),
  // notice 是**刻意开放**的一格：`kind` 由生产方自定，载荷随之而变。这是协议里唯一
  // 声明为可扩展的事件，把它收成闭集等于关掉扩展点。
  z.object({ type: z.literal('notice'), kind: z.string(), payload: z.unknown() }),
  z.object({ type: z.literal('end') }),
  z.object({ type: z.literal('error'), payload: SerializedErrorSchema }),
])

export { ChatStreamEventSchema, StreamStatePayloadSchema }

/** 只读取当前协议事件；其他格式由调用方按日志损坏处理。 */
export function readRecoveryItem(raw: unknown): Nullable<ChatStreamSnapshotItem> {
  if (!isPlainObject(raw) || !Number.isSafeInteger(raw.sequence)) return null
  const sequence = raw.sequence as number
  if (raw.kind !== 'event' || !isPlainObject(raw.event)) return null
  if (!ChatStreamEventSchema.safeParse(raw.event).success) return null
  return { kind: 'event', sequence, event: raw.event as ChatStreamEvent }
}

/** 每个成员 archive 中的流恢复文件。 */
export const StreamRecoveryFileName = 'stream-recovery-v1.jsonl'

/** 将恢复存储错误交给产品文案。 */
export function recoveryError(message: string, code = 'STORAGE_READ_FAILED'): AppError {
  return userFacingError(code, message, {
    key:
      code === 'STORAGE_RESOURCE_CLOSED'
        ? 'errors.storage.sessionClosed'
        : 'errors.storage.streamRecoveryUnavailable',
  })
}
