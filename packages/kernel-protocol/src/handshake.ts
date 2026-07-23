// 域：协议版本与能力协商握手（宪章 §1 能力协商、拓扑 §一 kernel-protocol 定义能力协商握手）。
import { z } from 'zod'

/**
 * kernel 协议主版本号。
 *
 * 同一 major 内 wire 形状**只增不改**（见 README）：新增字段走可选/新 entry 类型，
 * 已发布字段与语义在同 major 内冻结。老包配新 kernel 必须能跑（协商降能力），
 * 新包配老 kernel 必须拒载。
 */
export const KernelProtocolVersion = 1

/**
 * 单个能力描述符。
 *
 * - `id`：能力标识（如浏览器能力包、记忆能力）。
 * - `version`：该能力自身的整数版本，与协议主版本正交。
 * - `catalogRevision`：该能力当前工具目录的修订号，等于其 schema bundle 的哈希。
 */
export const CapabilityDescriptorSchema = z.strictObject({
  id: z.string(),
  version: z.number().int(),
  catalogRevision: z.string(),
})
export type CapabilityDescriptor = z.infer<typeof CapabilityDescriptorSchema>

/**
 * 握手形状：连接建立时 kernel 上报的协议版本、kernel 版本与能力清单。
 *
 * 客户端据此做滑动窗口兼容判定（kernel N 支持 pack N±1，窗外拒载给升级指引）。
 */
export const KernelHandshakeSchema = z.strictObject({
  protocolVersion: z.literal(KernelProtocolVersion),
  kernelVersion: z.string(),
  capabilities: z.array(CapabilityDescriptorSchema),
})
export type KernelHandshake = z.infer<typeof KernelHandshakeSchema>
