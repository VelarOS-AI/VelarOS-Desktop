import {
  ALL_STREAM_RUNTIME_STATE_KINDS,
  type ChatStreamEvent,
  type ChatStreamSnapshotItem,
  type StreamStatePayload,
} from '@velaros/ipc/protocol'
import { z } from 'zod'

import { isPlainObject, isString } from '@velaros-ai/velaros/core'
import type { AppError } from '@velaros-ai/velaros/core/error'
import type { SerializedError } from '@velaros-ai/velaros/core/error'

import { userFacingError } from '@shared/UserFacingError'

import type { StreamStateCheckedPayload, StreamStateOpaqueKind } from '../types/StreamingTypes'

/**
 * Desktop 恢复日志的事件校验与读回。
 * 用户可见事件逐字段校验；复杂状态载荷校验判别字段与对象形状。
 * 协议类型约束输出，契约样本表验证状态分支覆盖。
 */

/**
 * 第 2 档校验的构造器：钉住 `kind` 闭集 + 「是对象」，深层结构交回协议类型。
 *
 * 用 `z.custom` 而不是 `z.looseObject`，是因为 `looseObject` 的推断输出是
 * `{ [k: string]: unknown }`，它不可赋给判别联合里的那一支——`z.ZodType<T>`
 * 的标注会当场编译失败。`z.custom<T>` 让谓词承担运行期判定、让 `T` 承担编译期形状，
 * 两侧各自诚实。
 */
function kindPinnedPayload<T extends { kind: string }>(
  kinds: ReadonlyArray<T['kind']>
): z.ZodType<T> {
  const allowed = new Set<string>(kinds)
  return z.custom<T>(
    (value) => isPlainObject(value) && isString(value.kind) && allowed.has(value.kind),
    { message: `载荷的 kind 必须是 ${kinds.join(' / ')} 之一。` }
  )
}

/** `AppError.serialize()` 的线上形态；`code` 在协议里是开放字符串（`ErrorCode` 含 `string & {}`）。 */
const SerializedErrorSchema: z.ZodType<SerializedError> = z.object({
  code: z.string(),
  message: z.string(),
  context: z.record(z.string(), z.unknown()).optional(),
})

const VerificationReferenceSchema = z.object({
  sessionId: z.string().min(1),
  id: z.string().min(1),
})
const VerificationArtifactSchema = z.object({
  identity: z.string().min(1),
  revision: z.string().optional(),
  contentHash: z.string().min(1),
})

/** 逐字段校验状态分支；协议样本表验证覆盖完整，输入回执必须包含身份。 */
const StreamStateCheckedPayloadSchema: z.ZodType<StreamStateCheckedPayload> = z.discriminatedUnion(
  'kind',
  [
    z.object({ kind: z.literal('input-applied'), inputId: z.string() }),
    // teamPhase 是能力包登记的开放标量，不发明闭集。
    z.object({
      kind: z.literal('phase'),
      teamPhase: z.string(),
      interactionResolved: z.literal(true).optional(),
      modelWait: z
        .object({ retryAt: z.number().finite().nonnegative(), message: z.string() })
        .optional(),
    }),
    z.object({ kind: z.literal('turn-start'), turn: z.number() }),
    z.object({ kind: z.literal('turn-end'), turn: z.number() }),
    z.object({
      kind: z.literal('verification'),
      completed: z.boolean(),
      verified: z.boolean(),
      scope: z.string().optional(),
      checkedAt: z.string().optional(),
      checks: z
        .array(
          z.object({
            label: z.string(),
            status: z.enum(['passed', 'failed', 'unknown']),
            complete: z.boolean().optional(),
            id: z.string().optional(),
            scope: z.string().optional(),
            checkedAt: z.string().optional(),
            verifierId: z.string().optional(),
            verifierVersion: z.string().optional(),
            evidenceRefs: z.array(VerificationReferenceSchema).max(8).optional(),
            proofRef: VerificationReferenceSchema.optional(),
            reusedFrom: VerificationReferenceSchema.optional(),
            applicability: z.enum(['current', 'historical', 'unknown']).optional(),
            requirement: z
              .object({
                id: z.string().min(1),
                label: z.string().min(1),
                artifacts: z.array(z.string().min(1)).min(1).max(32),
                sourceRefs: z.array(VerificationReferenceSchema).min(1).max(8),
              })
              .optional(),
            artifact: VerificationArtifactSchema.partial({ contentHash: true }).optional(),
            artifacts: z.array(VerificationArtifactSchema).min(1).max(32).optional(),
          })
        )
        .max(256),
    }),
    z.object({
      kind: z.literal('reconnecting'),
      attempt: z.number(),
      maxAttempts: z.number().nullish(),
      message: z.string().nullish(),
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
      kind: z.literal('awaiting-input'),
      executionId: z.string(),
      question: z.string(),
    }),
  ]
)

/** 校验三种复杂状态，与逐字段分支共同覆盖协议状态。 */
const StreamStateOpaquePayloadSchema: z.ZodType<
  Extract<StreamStatePayload, { kind: StreamStateOpaqueKind }>
> = z.union([
  kindPinnedPayload<Extract<StreamStatePayload, { kind: 'usage-telemetry' }>>(['usage-telemetry']),
  kindPinnedPayload<Extract<StreamStatePayload, { kind: 'context-usage-estimate' }>>([
    'context-usage-estimate',
  ]),
  kindPinnedPayload<Extract<StreamStatePayload, { kind: 'awaiting-confirmation' }>>([
    'awaiting-confirmation',
  ]),
])

/**
 * `StreamStatePayload`（= `ChatRuntimeEvent`）由逐字段校验与三支 kind-pinned 状态共同覆盖。
 * 契约测试按 `ALL_STREAM_RUNTIME_STATE_KINDS` 逐支验证，不维护状态总数的另一份定义。
 */
const StreamStatePayloadSchema: z.ZodType<StreamStatePayload> = z.union([
  StreamStateCheckedPayloadSchema,
  StreamStateOpaquePayloadSchema,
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

export { ChatStreamEventSchema, StreamStateCheckedPayloadSchema, StreamStatePayloadSchema }

/** 这一版还会写进恢复日志的事件类型；键集由协议联合约束，加一支事件时这里跟着加。 */
const CurrentStreamEventTypes: Record<ChatStreamEvent['type'], true> = {
  state: true,
  notice: true,
  end: true,
  error: true,
}

/**
 * 旧版本写下、这一版不再产生的事件：思考、工具、子线程、调试这些事件类型，以及已退役的运行状态。
 * 没有字符串 `type` 的不算，按损坏处理。
 */
function isRetiredStreamEvent(event: Record<string, unknown>): boolean {
  if (!isString(event.type)) return false
  if (!Object.hasOwn(CurrentStreamEventTypes, event.type)) return true
  return (
    event.type === 'state' &&
    isPlainObject(event.payload) &&
    isString(event.payload.kind) &&
    !(ALL_STREAM_RUNTIME_STATE_KINDS as readonly string[]).includes(event.payload.kind)
  )
}

/**
 * 读回恢复日志里的一项。旧版本的正文增量（`delta`）与这一版不再产生的事件读成 `retired`，
 * 渲染端只确认序号；这一版的事件按闭集校验后原样保留。缺序号、形状不对或当前事件校验不过的
 * 返回 null，由调用方按日志损坏处理。
 */
export function readRecoveryItem(raw: unknown): Nullable<ChatStreamSnapshotItem> {
  if (!isPlainObject(raw) || !Number.isSafeInteger(raw.sequence)) return null
  const sequence = raw.sequence as number
  if (raw.kind === 'retired' || raw.kind === 'delta') return { kind: 'retired', sequence }
  if (raw.kind !== 'event' || !isPlainObject(raw.event)) return null
  if (isRetiredStreamEvent(raw.event)) return { kind: 'retired', sequence }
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

/** Desktop 聊天协议以结束事件或终态结束一轮流。 */
export function isTerminalStreamEvent(event: ChatStreamEvent): boolean {
  return (
    event.type === 'end' ||
    event.type === 'error' ||
    (event.type === 'state' && ['done', 'aborted', 'error'].includes(event.payload.kind))
  )
}
