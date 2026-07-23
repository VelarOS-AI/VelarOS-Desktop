// 域：契约租约（宪章 §3 契约租约协议 + §10 守护清单校准常数；从 WebConversationProtocol 泛化重新声明）。
import { z } from 'zod'

import { KernelProtocolVersion } from './handshake'

/**
 * 租约强制续租时间窗口：10 分钟。
 *
 * 宪章 §10 守护清单校准值，**原样带走、禁顺手重估**；只能被新实验推翻，不能被新架构删除。
 */
export const LeaseRenewalWindowMs = 10 * 60 * 1000

/**
 * 租约强制续租轮次上限：6 轮。
 *
 * 宪章 §10 守护清单校准值，与 {@link LeaseRenewalWindowMs} 同源，原样。
 */
export const LeaseRenewalTurnLimit = 6

/** 目录自恢复发现工具名：拉取当前完整工具清单（宪章 §3）。 */
export const ToolCatalogDiscoveryToolName = 'velaros_tool_catalog'

/** schema 自恢复发现工具名：按需拉取某工具的精确输入 schema（宪章 §3）。 */
export const ToolSchemaDiscoveryToolName = 'velaros_tool_schema'

/**
 * 单个工具目录条目。
 *
 * `inputSchema` 是 per-host 投影后的窄化 schema（宪章 §6 per-host 目录投影）。
 */
export const ToolDescriptorSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  inputSchema: z.record(z.string(), z.unknown()),
  category: z.string().optional(),
  readOnly: z.boolean().optional(),
})
export type ToolDescriptor = z.infer<typeof ToolDescriptorSchema>

/**
 * 工具目录快照：`catalogRevision` 绑定精确的可见工具集。
 *
 * `catalogRevision` 语义 = sha256(工具 schema bundle)，作为不透明字符串在协议里流转。
 */
export const ToolCatalogSnapshotSchema = z.strictObject({
  protocolVersion: z.literal(KernelProtocolVersion),
  catalogRevision: z.string(),
  tools: z.array(ToolDescriptorSchema),
})
export type ToolCatalogSnapshot = z.infer<typeof ToolCatalogSnapshotSchema>

/**
 * 契约租约状态。
 *
 * - `contractId` 语义 = sha256(device:session:revision)，标识当前执行协议（宪章 §3）。
 * - `catalogRevision` 绑定该租约生效时的工具集修订号。
 * - `renewedAt` / `turnsSinceRefresh` / `needsRefresh` 驱动 10min-6 轮强制续租判定。
 */
export const ContractLeaseSchema = z.strictObject({
  contractId: z.string(),
  catalogRevision: z.string(),
  renewedAt: z.number().int(),
  turnsSinceRefresh: z.number().int(),
  needsRefresh: z.boolean(),
})
export type ContractLease = z.infer<typeof ContractLeaseSchema>

/**
 * 工具调用信封（远端大脑 → kernel）。
 *
 * 双向都携带 `contractId` + `catalogRevision`。信封是**执行请求，不是授权令牌**——
 * kernel 的 ToolRegistry / policy / ApprovalPort 才是权威（宪章 §3）。
 */
export const VelarToolCallEnvelopeSchema = z.strictObject({
  protocolVersion: z.literal(KernelProtocolVersion),
  contractId: z.string(),
  catalogRevision: z.string(),
  toolCallId: z.string(),
  toolName: z.string(),
  input: z.record(z.string(), z.unknown()),
})
export type VelarToolCallEnvelope = z.infer<typeof VelarToolCallEnvelopeSchema>

/** 工具结果状态：成功 / 执行出错 / 权限拒绝。 */
export const VelarToolResultStatusSchema = z.enum(['success', 'error', 'denied'])
export type VelarToolResultStatus = z.infer<typeof VelarToolResultStatusSchema>

/**
 * 工具结果信封（kernel → 远端大脑）。
 *
 * 同样携带 `contractId` + `catalogRevision`（双信封对称）。`output` 在成功时出现，
 * `error` 在出错/拒绝时出现——两者都是可选属性（未提供即语言原生 undefined）。
 */
export const VelarToolResultEnvelopeSchema = z.strictObject({
  protocolVersion: z.literal(KernelProtocolVersion),
  contractId: z.string(),
  catalogRevision: z.string(),
  toolCallId: z.string(),
  toolName: z.string(),
  status: VelarToolResultStatusSchema,
  output: z.unknown().optional(),
  error: z.string().optional(),
})
export type VelarToolResultEnvelope = z.infer<typeof VelarToolResultEnvelopeSchema>

/**
 * 租约拒绝原因。
 *
 * 覆盖 web 桥"stale / unknown / malformed / out-of-scope"四类拒绝前置校验（web-agent-bridge 文档）。
 */
export const LeaseDenialReasonSchema = z.enum([
  'stale-revision',
  'unknown-contract',
  'unknown-tool',
  'out-of-scope',
  'malformed',
])
export type LeaseDenialReason = z.infer<typeof LeaseDenialReasonSchema>

/**
 * 目录修订失配时的拒绝响应。
 *
 * 与工具结果信封的 `status: 'denied'`（权限拒绝）是**两个不同的 denied**：
 * 本响应是**执行前**的租约层拒绝，回传 `latestCatalogRevision` 触发客户端续租，**不崩**
 * （宪章 §3 / 拓扑 §五 运行期续租动词）。
 */
export const LeaseDeniedResponseSchema = z.strictObject({
  protocolVersion: z.literal(KernelProtocolVersion),
  status: z.literal('denied'),
  reason: LeaseDenialReasonSchema,
  contractId: z.string().nullable(),
  latestCatalogRevision: z.string(),
})
export type LeaseDeniedResponse = z.infer<typeof LeaseDeniedResponseSchema>
