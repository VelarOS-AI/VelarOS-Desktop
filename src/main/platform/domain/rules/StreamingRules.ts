import type { AppError } from '@velaros-ai/core/error'
import { isPlainObject, isString } from '@velaros-ai/core'
import { userFacingError } from '@shared/errors/UserFacingError'
import type { StreamStateOpaqueKind, StreamStateCheckedPayload } from '../types/StreamingTypes'
import type {
  ChatStreamEvent,
  ChatStreamSnapshot,
  ChatStreamSnapshotItem,
  StreamDebugPayload,
  StreamReasoningPayload,
  StreamStatePayload,
  StreamToolCallPayload,
  StreamToolMetadataPayload,
  StreamToolProgressPayload,
  StreamToolResultPayload,
  StreamWorkerThreadPayload,
} from '@velaros-ai/agent/protocol'
import type { SerializedError } from '@velaros-ai/core/error'
import { z } from 'zod'

/**
 * Desktop 恢复日志的事件与快照校验。
 * 用户可见事件逐字段校验；复杂调试和上下文载荷校验判别字段与对象形状。
 * 协议类型约束输出，契约样本表验证状态分支覆盖。
 */

/**
 * 第 2 档校验的构造器：钉住 `kind` 闭集 + 「是对象」，深层结构交回协议类型。
 *
 * 用 `z.custom` 而不是 `z.looseObject`，是因为 `looseObject` 的推断输出是
 * `{ [k: string]: unknown }`，它不可赋给 `StreamDebugPayload` 这类判别联合——`z.ZodType<T>`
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

/** 推理增量：内联 `<think>` 抽取与 provider 原生 reasoning 走同一格。 */
const StreamReasoningPayloadSchema: z.ZodType<StreamReasoningPayload> = z.object({
  id: z.string(),
  text: z.string(),
})

/** 工具调用开始；categoryId 由能力包登记。 */
const StreamToolCallPayloadSchema: z.ZodType<StreamToolCallPayload> = z.object({
  toolCallId: z.string(),
  toolName: z.string(),
  args: z.record(z.string(), z.unknown()),
  categoryId: z.string().optional(),
})

/** 工具执行期的增量输出（长命令的滚动日志）。 */
const StreamToolProgressPayloadSchema: z.ZodType<StreamToolProgressPayload> = z.object({
  toolCallId: z.string(),
  chunk: z.string(),
  timestamp: z.number().optional(),
})

/** 工具卡的标题与元数据补写。 */
const StreamToolMetadataPayloadSchema: z.ZodType<StreamToolMetadataPayload> = z.object({
  toolCallId: z.string(),
  title: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  timestamp: z.number().optional(),
})

/** 工具副作用语义：后端算好后附上，壳不解析结果本身。 */
const StreamToolResultEffectsSchema = z.object({
  contextInvalidated: z.boolean().optional(),
  resourceChanged: z.boolean().optional(),
  changedResourceId: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
})

/** 工具交给模型读的图片；媒体类型是闭集（协议里就是两支字面量）。 */
const StreamToolResultModelImageSchema = z.object({
  data: z.string(),
  mediaType: z.union([z.literal('image/png'), z.literal('image/jpeg')]),
})

/** 工具结果；`result` 是工具自有的返回值，协议侧就是 `unknown`。 */
const StreamToolResultPayloadSchema: z.ZodType<StreamToolResultPayload> = z.object({
  toolCallId: z.string(),
  result: z.unknown(),
  error: z.string().optional(),
  effects: StreamToolResultEffectsSchema.optional(),
  modelImage: StreamToolResultModelImageSchema.optional(),
})

/** 线程事件保留协议的计划图载荷，校验对象及 kind。 */
const StreamWorkerThreadPayloadSchema: z.ZodType<StreamWorkerThreadPayload> =
  kindPinnedPayload<StreamWorkerThreadPayload>(['worker-thread'])

/** 调试事件按三种协议 kind 校验对象，深层执行记录由协议定义。 */
const StreamDebugPayloadSchema: z.ZodType<StreamDebugPayload> =
  kindPinnedPayload<StreamDebugPayload>(['turn-context', 'assistant-raw', 'execution-graph'])

/** 逐字段校验状态分支；协议样本表验证覆盖完整，输入回执必须包含身份。 */
const StreamStateCheckedPayloadSchema: z.ZodType<StreamStateCheckedPayload> = z.discriminatedUnion(
  'kind',
  [
    z.object({ kind: z.literal('input-applied'), inputId: z.string() }),
    // teamPhase 是能力包登记的开放标量，不发明闭集。
    z.object({ kind: z.literal('phase'), teamPhase: z.string() }),
    z.object({ kind: z.literal('turn-start'), turn: z.number() }),
    z.object({ kind: z.literal('turn-end'), turn: z.number() }),
    z.object({
      kind: z.literal('reconnecting'),
      attempt: z.number(),
      maxAttempts: z.number().nullish(),
      message: z.string().nullish(),
    }),
    z.object({
      kind: z.literal('retrying-turn'),
      turn: z.number(),
      attempt: z.number(),
      maxAttempts: z.number().nullish(),
      message: z.string().nullish(),
    }),
    z.object({ kind: z.literal('done'), message: z.string().optional() }),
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
  z.object({ type: z.literal('reasoning'), payload: StreamReasoningPayloadSchema }),
  z.object({ type: z.literal('tool-call'), payload: StreamToolCallPayloadSchema }),
  z.object({ type: z.literal('tool-progress'), payload: StreamToolProgressPayloadSchema }),
  z.object({ type: z.literal('tool-metadata'), payload: StreamToolMetadataPayloadSchema }),
  z.object({ type: z.literal('tool-result'), payload: StreamToolResultPayloadSchema }),
  z.object({ type: z.literal('worker-thread'), payload: StreamWorkerThreadPayloadSchema }),
  z.object({ type: z.literal('state'), payload: StreamStatePayloadSchema }),
  z.object({ type: z.literal('debug'), payload: StreamDebugPayloadSchema }),
  // notice 是**刻意开放**的一格：`kind` 由生产方自定，载荷随之而变。这是协议里唯一
  // 声明为可扩展的事件，把它收成闭集等于关掉扩展点。
  z.object({ type: z.literal('notice'), kind: z.string(), payload: z.unknown() }),
  z.object({ type: z.literal('end') }),
  z.object({ type: z.literal('error'), payload: SerializedErrorSchema }),
])

/** 快照条目：与推送同形的 delta / event 两支，各自带 sequence。 */
const ChatStreamSnapshotItemSchema: z.ZodType<ChatStreamSnapshotItem> = z.discriminatedUnion(
  'kind',
  [
    z.object({ kind: z.literal('delta'), sequence: z.number(), text: z.string() }),
    z.object({ kind: z.literal('event'), sequence: z.number(), event: ChatStreamEventSchema }),
  ]
)

/** 单会话快照。 */
const ChatStreamSnapshotSchema: z.ZodType<ChatStreamSnapshot> = z.object({
  sourceSessionId: z.string().min(1),
  isStreaming: z.boolean(),
  latestSequence: z.number(),
  items: z.array(ChatStreamSnapshotItemSchema),
})

export {
  ChatStreamEventSchema,
  ChatStreamSnapshotSchema,
  StreamStateCheckedPayloadSchema,
  StreamStatePayloadSchema,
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
