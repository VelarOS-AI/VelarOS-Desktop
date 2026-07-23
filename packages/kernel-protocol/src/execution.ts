// 域：执行层动词（宪章 §3 执行层——给"只借手脚"的 host 的无状态工具执行栈）。
import { z } from 'zod'

import {
  ToolDescriptorSchema,
  VelarToolCallEnvelopeSchema,
  VelarToolResultEnvelopeSchema,
} from './lease'
import { ModelMessageSchema } from './message'

/**
 * 宿主投影：`resolveCatalog(hostProjection)` 的入参（宪章 §6 per-host 目录投影）。
 *
 * kernel 据此窄化 schema、改写描述、按宿主已有能力剔除工具族——工具目录不再全局唯一。
 */
export const HostProjectionSchema = z.strictObject({
  hostId: z.string(),
  includeCategories: z.array(z.string()).nullable(),
  excludeToolNames: z.array(z.string()).nullable(),
})
export type HostProjection = z.infer<typeof HostProjectionSchema>

/** `resolveCatalog(hostProjection)` 请求。 */
export const ResolveCatalogRequestSchema = z.strictObject({
  hostProjection: HostProjectionSchema,
})
export type ResolveCatalogRequest = z.infer<typeof ResolveCatalogRequestSchema>

/** `resolveCatalog` 响应：投影后的可见工具集 + 目录修订号。 */
export const ResolveCatalogResponseSchema = z.strictObject({
  tools: z.array(ToolDescriptorSchema),
  catalogRevision: z.string(),
})
export type ResolveCatalogResponse = z.infer<typeof ResolveCatalogResponseSchema>

/** `describeToolSchema(name)` 请求。 */
export const DescribeToolSchemaRequestSchema = z.strictObject({
  name: z.string(),
})
export type DescribeToolSchemaRequest = z.infer<typeof DescribeToolSchemaRequestSchema>

/** `describeToolSchema` 响应：单个工具的精确描述符 + 目录修订号（供 schema 自恢复）。 */
export const DescribeToolSchemaResponseSchema = z.strictObject({
  tool: ToolDescriptorSchema,
  catalogRevision: z.string(),
})
export type DescribeToolSchemaResponse = z.infer<typeof DescribeToolSchemaResponseSchema>

/**
 * `executeTool(envelope) → result 信封`。
 *
 * 请求即工具调用信封，响应即工具结果信封——执行层是**全内核唯一工具执行路径**，
 * ApprovalPort 检查点只存在于这一层（宪章 §3）。
 */
export const ExecuteToolRequestSchema = VelarToolCallEnvelopeSchema
export type ExecuteToolRequest = z.infer<typeof ExecuteToolRequestSchema>
export const ExecuteToolResponseSchema = VelarToolResultEnvelopeSchema
export type ExecuteToolResponse = z.infer<typeof ExecuteToolResponseSchema>

/**
 * `bindWorkspace(opaqueTargetId)` 请求。
 *
 * `opaqueTargetId` 是设备作用域的不透明标识（跨信任边界，本地路径/会话 id 永不出协议）。
 */
export const BindWorkspaceRequestSchema = z.strictObject({
  opaqueTargetId: z.string(),
})
export type BindWorkspaceRequest = z.infer<typeof BindWorkspaceRequestSchema>

/** `bindWorkspace` 响应：绑定结果 + 绑定后可见目录的修订号。 */
export const BindWorkspaceResponseSchema = z.strictObject({
  bound: z.boolean(),
  catalogRevision: z.string(),
})
export type BindWorkspaceResponse = z.infer<typeof BindWorkspaceResponseSchema>

/** `runTurn` 可选项：无状态单轮 loop 的模型与轮次上限（缺省用可选属性表达"未提供"）。 */
export const RunTurnOptionsSchema = z.strictObject({
  modelId: z.string().optional(),
  maxToolTurns: z.number().int().optional(),
})
export type RunTurnOptions = z.infer<typeof RunTurnOptionsSchema>

/**
 * `runTurn(messages, tools, opts)` 请求。
 *
 * 无状态单轮 loop（pi inMemory session 等价物）：传入消息与工具集，kernel 跑一轮流式 loop。
 */
export const RunTurnRequestSchema = z.strictObject({
  messages: z.array(ModelMessageSchema),
  tools: z.array(ToolDescriptorSchema),
  options: RunTurnOptionsSchema.optional(),
})
export type RunTurnRequest = z.infer<typeof RunTurnRequestSchema>

/** `runTurn` 响应：本轮追加的消息与本轮产生的工具结果信封。 */
export const RunTurnResponseSchema = z.strictObject({
  messages: z.array(ModelMessageSchema),
  toolResults: z.array(VelarToolResultEnvelopeSchema),
})
export type RunTurnResponse = z.infer<typeof RunTurnResponseSchema>
