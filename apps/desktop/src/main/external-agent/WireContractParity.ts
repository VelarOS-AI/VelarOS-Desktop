import type {
  ProviderSurfaceBinding,
  ProviderSurfaceToolCall,
  ProviderSurfaceToolDescriptor,
  ProviderSurfaceToolResult,
} from '@velaros-ai/surface-protocol'

import type {
  WebConversationBinding,
  WebWireToolCallEnvelope,
  WebWireToolDescriptor,
  WebWireToolResultEnvelope,
} from '@velaros/ipc'

/**
 * 扩展桥 wire 形状的**双份一致性门**。
 *
 * 现状：同一套 provider-owned surface 契约存在两份——Desktop 的 `@velaros/ipc`
 * （TS interface）与 Platform 的 `@velaros-ai/surface-protocol`（zod strictObject）。
 * 两边字段逐个相同，但没有任何东西拦着它们分叉，而分叉的代价是**已部署的浏览器扩展在
 * 两个宿主上行为不一致**——这类问题只会在用户那边现形。
 *
 * 在两份合一之前，先用编译期断言把它们钉在一起：任一侧加字段、改可空性或改类型，这里立刻红。
 * 合并完成后整个文件删除（它是过渡期的脚手架，不是长期资产）。
 *
 * 为什么不直接改成消费 surface-protocol：Desktop 这份是纯类型无校验，Platform 那份是 zod
 * strictObject，切过去等于给一条**已经在线上跑的**扩展链路加运行时校验。那是该做的事，但要
 * 单独做、单独验，不能顺手夹带。
 */
type MutuallyAssignable<TLeft, TRight> = [TLeft] extends [TRight]
  ? [TRight] extends [TLeft]
    ? true
    : never
  : never

/**
 * 每一格都必须是 `true`；变成 `never` 就是两份 wire 已经漂了。
 *
 * 断言失败时 tsc 报的是「Type 'true' does not satisfy the expected type 'never'」——
 * 看到这条就去比对该形状在两侧的字段，不要直接改断言。
 */
// check:dead-export-ok 无消费者是有意的：导出只为让 tsc 把本文件纳入 program 并求值上面的断言
export const ExternalAgentWireContractParity = {
  binding: true satisfies MutuallyAssignable<WebConversationBinding, ProviderSurfaceBinding>,
  toolDescriptor: true satisfies MutuallyAssignable<
    WebWireToolDescriptor,
    ProviderSurfaceToolDescriptor
  >,
  toolCall: true satisfies MutuallyAssignable<WebWireToolCallEnvelope, ProviderSurfaceToolCall>,
  toolResult: true satisfies MutuallyAssignable<
    WebWireToolResultEnvelope,
    ProviderSurfaceToolResult
  >,
} as const
