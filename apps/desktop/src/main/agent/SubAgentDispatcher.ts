// Strangler re-export shim：SubAgentDispatcher 域已迁入 @velaros-ai/agent-runtime
// （packages/agent-runtime/src/kernel/dispatch/，按域拆派发/并发闸/结果格式化/指令/进度账本）。
// 本文件保留旧导入路径，消费者与 execution/Runtime.ts 接线不动，直至指挥官合流时统一 rewire。
export type { SubAgentDispatchRequest } from '@velaros-ai/agent-runtime'
export { resolveSubAgentExecutionKey, SubAgentDispatcher } from '@velaros-ai/agent-runtime'
