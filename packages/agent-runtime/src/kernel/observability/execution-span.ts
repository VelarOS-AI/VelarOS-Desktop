// 域：执行观测 span 模型（宪章 §11「可观测性重构」：span 模型覆盖 run/turn/model/tool/memory/policy
//     + token/cost/latency 指标；观测 entry = 开放数据面类型学，自带渲染）。
//
// 这是 **kernel-protocol 提案的本地原型**（#37 阶段 A 存在证明）：span 形状先在本域立住并跑通往返，
// 裁决后才作为 **独立 schema 追加** 进 `@velaros/kernel-protocol`（与 SessionEntrySchema 并列、不改它）。
// 与会话树 entry 同构：判别字段（这里是 `category`）+ 树形指针（`parentSpanId`），一条 span = 一个可
// 审计可重放的执行节点；引擎只追加**已完成** span（进行中 span 驻留 recorder 内存，不落盘）。
import { z } from 'zod'

/** span 类别（宪章 §11 四类观测面 + run/turn 两个结构容器）。判别字段。 */
export const ExecutionSpanCategorySchema = z.enum(['run', 'turn', 'model', 'tool', 'memory', 'policy'])
export type ExecutionSpanCategory = z.infer<typeof ExecutionSpanCategorySchema>

/** span 收敛态：成功 / 出错 / 中止。进行中 span 不落盘故无 in-progress 态。 */
export const ExecutionSpanStatusSchema = z.enum(['ok', 'error', 'aborted'])
export type ExecutionSpanStatus = z.infer<typeof ExecutionSpanStatusSchema>

/**
 * span 度量四元组（宪章 §11「token/cost/latency 指标」）。
 *
 * 缺席一律用 null（宪章 §12.6 缺席值单一）——某类 span 天然无某项指标（如 tool span 无 token）时置 null，
 * 不省略字段（保形便于消费面无分支读取）。
 */
export const ExecutionSpanMetricsSchema = z.strictObject({
  latencyMs: z.number().nullable(),
  tokensIn: z.number().int().nullable(),
  tokensOut: z.number().int().nullable(),
  costUsd: z.number().nullable(),
})
export type ExecutionSpanMetrics = z.infer<typeof ExecutionSpanMetricsSchema>

/** 全 span 公共字段：身份 + 树形指针 + 时序 + 收敛态 + 度量。 */
const executionSpanBaseFields = {
  spanId: z.string(),
  /** 树形指针（宪章 §6 同构）；根 span（run）无父，用 Nullable 表达缺席。 */
  parentSpanId: z.string().nullable(),
  /** 所属执行 run 的 id（同一次 agent 执行的全部 span 共享）。 */
  runId: z.string(),
  sessionId: z.string(),
  /** 人读名（工具名 / 'provider-request' / 'recall_context' 等）。 */
  name: z.string(),
  startedAt: z.number().int(),
  /** 收敛时刻；只追加已完成 span，故落盘记录恒有值。 */
  endedAt: z.number().int(),
  status: ExecutionSpanStatusSchema,
  metrics: ExecutionSpanMetricsSchema,
}

/** run span：一次完整 agent 执行的根节点。 */
export const RunSpanSchema = z.strictObject({
  ...executionSpanBaseFields,
  category: z.literal('run'),
  /** 触发本次执行的输入 id（缺席用 null）。 */
  rootInputId: z.string().nullable(),
})
export type RunSpan = z.infer<typeof RunSpanSchema>

/** turn span：run 内一次 provider 生成回合的结构容器。 */
export const TurnSpanSchema = z.strictObject({
  ...executionSpanBaseFields,
  category: z.literal('turn'),
  turn: z.number().int(),
  roleId: z.string().nullable(),
  model: z.string().nullable(),
})
export type TurnSpan = z.infer<typeof TurnSpanSchema>

/** model span：一次 provider 请求/响应（承载 token/cost/latency 的主要来源）。 */
export const ModelSpanSchema = z.strictObject({
  ...executionSpanBaseFields,
  category: z.literal('model'),
  provider: z.string(),
  model: z.string(),
  /** Ring0 请求指纹（与 context-replays 对齐，便于跨账本关联）。 */
  requestFingerprint: z.string().nullable(),
  finishReason: z.string().nullable(),
})
export type ModelSpan = z.infer<typeof ModelSpanSchema>

/** tool span：一次工具调用（从执行三件套生命周期发出）。 */
export const ToolSpanSchema = z.strictObject({
  ...executionSpanBaseFields,
  category: z.literal('tool'),
  toolCallId: z.string(),
  toolName: z.string(),
  toolCategoryId: z.string().nullable(),
  /** 失败时的结构化错误码（成功用 null）。 */
  errorCode: z.string().nullable(),
})
export type ToolSpan = z.infer<typeof ToolSpanSchema>

/** memory span：一次记忆召回/采集（三端口的观测投影，不含记忆 schema）。 */
export const MemorySpanSchema = z.strictObject({
  ...executionSpanBaseFields,
  category: z.literal('memory'),
  operation: z.enum(['recall', 'capture']),
  ref: z.string().nullable(),
  /** 召回是否命中（采集/未知用 null）。 */
  found: z.boolean().nullable(),
})
export type MemorySpan = z.infer<typeof MemorySpanSchema>

/** policy span：一次控制面/审批决策（收编 control-plane ledger entry 的 source/action/reason 形状）。 */
export const PolicySpanSchema = z.strictObject({
  ...executionSpanBaseFields,
  category: z.literal('policy'),
  source: z.string(),
  action: z.string(),
  reason: z.string(),
})
export type PolicySpan = z.infer<typeof PolicySpanSchema>

/**
 * 执行 span 判别联合（判别字段 `category`，贴 SessionEntrySchema 的 `type` 判别惯例）。
 *
 * **开放追加，不开放修改**（宪章 §6）：新增观测类别 = 追加一个 span 变体，已发布变体字段在同 major 内不改。
 */
export const ExecutionSpanSchema = z.discriminatedUnion('category', [
  RunSpanSchema,
  TurnSpanSchema,
  ModelSpanSchema,
  ToolSpanSchema,
  MemorySpanSchema,
  PolicySpanSchema,
])
export type ExecutionSpan = z.infer<typeof ExecutionSpanSchema>

/** 全 null 度量（无任何指标的 span 起手值）。 */
export function emptyExecutionSpanMetrics(): ExecutionSpanMetrics {
  return { latencyMs: null, tokensIn: null, tokensOut: null, costUsd: null }
}
