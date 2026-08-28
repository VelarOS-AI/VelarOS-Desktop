import type {
  ChatStreamDeltaEnvelope,
  ChatStreamEvent,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotCursor,
  ChatStreamSnapshotItem,
  ChatStreamSnapshotRequest,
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
 * `ChatStreamEvent` 的 **wire 权威**（0003 规格裁决 2 / 修订账本 #8）。
 *
 * ## 为什么落在这里而不是 platform
 * 流事件是壳与服务之间唯一的高频下行数据，Vel 侧的 11-case 判别联合由 L4 生成器从本文件
 * 产出。platform 的发版列车比 P2 的波次慢，等它 = 壳侧要么手抄一份联合（第二真值），要么
 * 停工等车。裁决 2 因此把 wire 权威先放在 `@velaros/ipc`，platform 后续收编。
 *
 * ## TS 单源约束 zod（本文件唯一的机械保证）
 * 每个导出的 schema 都以 `z.ZodType<T>` 标注，`T` 取自 `@velaros-ai/agent/protocol` 的 TS 类型。
 * 于是 zod 形状漂离 TS 类型时**当场编译失败**——协议加一个 case、改一个字段名，这里就红。
 * 反过来不成立（zod 可以比 TS 松），所以下面对每处「松」都写明松到哪一层、为什么。
 *
 * ## 三档校验深度（判据：这一格 P2a 的壳读不读）
 *  1. **逐字段**——`reasoning` / `tool-*` / `state` / `end` / `error` / `notice`。壳按它们
 *     驱动渲染与终态判定，形状不对就是渲染错，必须在传输层当场拒。
 *  2. **判别字段 + 结构**——`worker-thread` / `debug`。它们的载荷深处挂着 `PlanTaskDagContract`、
 *     `ExecutionTaskRecord[]`、`ContextUsageEstimate` 这类**产品/协议自有的深层类型**，在这里
 *     重写一遍就是第二份真值（与 `sidecarChannelSchemas.ts` 文件头第 2 条同一条判据）。
 *     所以只钉住信封判别得出来的那一层：`kind` 在闭集里、载荷是对象。
 *  3. **不下钻的开放标量**——`ToolCategoryId` / `TeamExecutionPhase` 在协议里就是 `string`
 *     （能力包自行登记，core 刻意不定义闭集），这里照样是 `string`，不发明闭集。
 *
 * 判别字段永远在第 1 档：`type` 的 11 个值与 `state.kind` 的 12 个值是**闭集**，多一个少一个
 * 都会被拒。生成器要的正是这两个闭集。
 */

/** 深层载荷的共同前置：得是个普通对象才谈得上读它的 `kind`。 */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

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
    (value) => isPlainRecord(value) && typeof value.kind === 'string' && allowed.has(value.kind),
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

/** 工具调用开始；`categoryId` 是能力包登记的开放标量（见文件头第 3 档）。 */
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

/**
 * 子 Agent 线程事件（第 2 档）。
 *
 * 深处挂着 `PlanTaskDagContract` / `CapabilityTaskTarget`——团队执行的计划图契约，
 * 权威在 `@velaros-ai/agent/protocol`。P2a 的壳不渲染它（子 Agent 卡是 P2b 之后的事），
 * 所以这里只保证「是这一格」，不复刻计划图。
 */
const StreamWorkerThreadPayloadSchema: z.ZodType<StreamWorkerThreadPayload> =
  kindPinnedPayload<StreamWorkerThreadPayload>(['worker-thread'])

/**
 * Debug 通道载荷（第 2 档）：turn-context / assistant-raw / execution-graph 三支。
 *
 * `execution-graph` 一支就嵌了 `ExecutionTaskRecord[]` 与 `ExecutionEventRecord[]`；
 * 在 wire schema 里重写这两张表 = 给执行记录做第二份定义，漂移时消费方还以为自己拿到了
 * 强类型。判别 `kind` 已足够让壳把它路由进 debug 面板。
 */
const StreamDebugPayloadSchema: z.ZodType<StreamDebugPayload> = kindPinnedPayload<StreamDebugPayload>(
  ['turn-context', 'assistant-raw', 'execution-graph']
)

/**
 * 走第 2 档的三支 state kind：载荷是治理 / 记账 / 确认卡投影，P2a 的壳一格都不读。
 *
 * `usage-telemetry` 与 `context-usage-estimate` 深处是 `ContextUsageEstimate` +
 * `StreamContextGovernanceState` + 逐条 ledger；`awaiting-confirmation` 深处是
 * `ConfirmationRequestDetail` 与 `UserActionCard[]`。三者都在 `@velaros-ai/agent/protocol`
 * 有权威定义，在这里深写一遍只会制造一份必然漂移的副本。
 *
 * 抽成具名类型是为了让下面那句 `Exclude` 有话可说：**第 1 档 = 十二支减去这三支**。
 */
type StreamStateOpaqueKind = 'usage-telemetry' | 'context-usage-estimate' | 'awaiting-confirmation'

/** 第 1 档的九支：逐字段校验，也正是能写成 zod 判别联合的那九支。 */
type StreamStateCheckedPayload = Exclude<StreamStatePayload, { kind: StreamStateOpaqueKind }>

/**
 * `StreamStatePayload` 里**能判别的九支**（P2a-1 裁决 a）。
 *
 * 这九支是**第 1 档里最要紧的**：`done` / `aborted` / `error` 是流的终态，壳靠它们收敛
 * 「执行中」态并停掉 Pacer；`phase` / `turn-*` 驱动进度显示。三个终态 kind 与协议的
 * `TERMINAL_STREAM_RUNTIME_STATE_KINDS` 同集（协议改了这里就编译失败）。
 *
 * ## 为什么它是独立的一份导出，而不是就地写在下面那个 union 里
 * zod 的 `discriminatedUnion` 只收对象分支，而十二支里有三支必须是 `z.custom`（上面那条），
 * 所以整支 `StreamStatePayload` 只能是 `z.union`——**而 `z.union` 的记录联合没有判别字段，
 * L4 生成器对它无从下手**，`state` 事件的 payload 因此落成 `unknown`（P2a-1）。把能判别的九支
 * 单独立成一份导出之后，生成器在这条路径上看到的是一个货真价实的判别联合，于是壳侧拿到的是
 * 九支带 tag 枚举的判别联合，而不是一个手抄的读取类型。
 *
 * 顺带把 sidecar 侧的失败消息也修好了：`z.union` 只会把十二份错误堆在一起，
 * `discriminatedUnion` 按 `kind` 挑中唯一一支，点名「是这一支的哪一格不合」。
 */
const StreamStateCheckedPayloadSchema: z.ZodType<StreamStateCheckedPayload> = z.discriminatedUnion(
  'kind',
  [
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

/**
 * 走第 2 档的那三支，合成一支。
 *
 * **不导出**是有意的：它是 `z.custom`，生成器对它只能是一条 `unknownDegrade`，导出一份只会
 * 让消费方的 manifest 多写一条豁免，换不来任何可读的类型。它在这里的职责只有一个——让
 * `StreamStatePayloadSchema` 的运行期受理面与协议的十二支**一格不差**。
 */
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
 * `StreamStatePayload`（= `ChatRuntimeEvent`）的十二支：九支判别 + 三支 kind-pinned。
 *
 * 受理面与拆分前逐值相同——这是本次改动的**唯一**不变量，`StreamStateCheckedPayloadSchema`
 * 的九支与 `StreamStateOpaquePayloadSchema` 的三支加起来就是协议的十二支（契约测试按
 * `ALL_STREAM_RUNTIME_STATE_KINDS` 逐支跑一遍）。
 */
const StreamStatePayloadSchema: z.ZodType<StreamStatePayload> = z.union([
  StreamStateCheckedPayloadSchema,
  StreamStateOpaquePayloadSchema,
])

/**
 * `ChatStreamEvent` 的 11-case 判别联合——**本文件的产出物**。
 *
 * 顺序与协议里的联合逐项对齐（reasoning → tool-call → tool-progress → tool-metadata →
 * tool-result → worker-thread → state → debug → notice → end → error），生成器按此产出
 * Vel 侧的判别联合。用 `z.discriminatedUnion` 而不是 `z.union`：11 支里挑一支的失败消息要
 * 点名「哪一支的哪一格不合」，`union` 只会把 11 份错误堆在一起。
 */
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

/**
 * 文本增量信封。
 *
 * `sequence` 在协议里是可选的，但**服务端推送的每一帧都必带**——它是断线重连按 cursor 补发的
 * 唯一依据。可选性留给协议里那些不经 snapshot store 的构造点，不是给传输层的许可。
 */
const ChatStreamDeltaEnvelopeSchema: z.ZodType<ChatStreamDeltaEnvelope> = z.object({
  sourceSessionId: z.string().min(1),
  text: z.string(),
  sequence: z.number().optional(),
})

/** 结构化事件信封。 */
const ChatStreamEventEnvelopeSchema: z.ZodType<ChatStreamEventEnvelope> = z.object({
  sourceSessionId: z.string().min(1),
  event: ChatStreamEventSchema,
  sequence: z.number().optional(),
})

/** 重放游标：某会话「我已经收到第 N 条」。 */
const ChatStreamSnapshotCursorSchema: z.ZodType<ChatStreamSnapshotCursor> = z.object({
  sessionId: z.string().min(1),
  afterSequence: z.number().nullish(),
})

/** 重放请求；`cursors` 缺席 = 要全部非空 session 的快照。 */
const ChatStreamSnapshotRequestSchema: z.ZodType<ChatStreamSnapshotRequest> = z.object({
  cursors: z.array(ChatStreamSnapshotCursorSchema).optional(),
})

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

/**
 * `stream-gap` 提示帧的载荷（P2a-3）。
 *
 * 服务端的推送有界：一条连接积压超限就停推并记账，排空后先发一帧 `stream-gap` 再恢复
 * （`src/sidecar-host/transport.ts` 的背压一节）。这一帧的 `channel` 是
 * `chat:get-stream-snapshots`——**通道名就是解法**：收到它的壳按自己手上的 cursor 调那条通道
 * 补齐。所以它不需要额外的语义约定，只需要一份形状权威。
 *
 * ## 为什么它必须有 schema
 * 它是**壳必须据以动作**的一帧（丢帧后按它补重放），却曾是全流程里唯一由构造点就地拼出、
 * 没有 schema 兜底的形状：改一个字段名，服务端与壳两边都不会红，症状是「重放悄悄不发生」。
 *
 * ## 这一支的单源方向与本文件其余部分相反
 * 别处是 TS 协议类型约束 zod（`z.ZodType<T>`）；这一帧在 `@velaros-ai/agent/protocol` 里没有
 * 对应类型——它是传输层自己的背压语义，权威**生在这里**。所以 TS 形态由 zod 推导
 * （{@link ChatStreamGapNotice}），构造点按推导出来的类型写，两边仍然只有一份真值。
 *
 * 两格的取值范围都写进 schema：
 *  - `droppedFrames` 至少是 1——丢了零帧就不是缺口，那样的一帧发出去只会让壳白跑一次重放；
 *  - `sourceSessionIds` 可以是空数组，那是「点不了名，请全量补」（推送载荷里读不出会话 id 时
 *    的退化路径），不是「什么都不用补」。
 */
const ChatStreamGapNoticeSchema = z.object({
  droppedFrames: z.number().int().min(1),
  sourceSessionIds: z.array(z.string().min(1)),
})

/** `stream-gap` 载荷的 TS 形态，由上面的 schema 推导；构造点按它写，改名两边一起红。 */
type ChatStreamGapNotice = z.infer<typeof ChatStreamGapNoticeSchema>

export {
  ChatStreamDeltaEnvelopeSchema,
  ChatStreamEventEnvelopeSchema,
  ChatStreamEventSchema,
  ChatStreamGapNoticeSchema,
  ChatStreamSnapshotCursorSchema,
  ChatStreamSnapshotItemSchema,
  ChatStreamSnapshotRequestSchema,
  ChatStreamSnapshotSchema,
  SerializedErrorSchema,
  StreamDebugPayloadSchema,
  StreamReasoningPayloadSchema,
  StreamStateCheckedPayloadSchema,
  StreamStatePayloadSchema,
  StreamToolCallPayloadSchema,
  StreamToolMetadataPayloadSchema,
  StreamToolProgressPayloadSchema,
  StreamToolResultPayloadSchema,
  StreamWorkerThreadPayloadSchema,
}
export type { ChatStreamGapNotice }
