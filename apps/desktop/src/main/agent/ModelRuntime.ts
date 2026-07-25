import type {
  AgentProvider as RunnerAgentProvider,
  ModelRuntime as RunnerModelRuntime,
  ResolvedAgentRuntime as RunnerResolvedAgentRuntime,
} from '@velaros-ai/agent-runtime'

/**
 * 迁移垫片：ModelRuntime 已入 `@velaros-ai/agent-runtime`（runner 单元）。此处按旧路径以类型别名转发，
 * 供 bootstrap/RuntimeTypes 等既有类型消费点无改动引用（装配值经 execution/Runtime.ts 直取包）。
 */
export type ModelRuntime = RunnerModelRuntime
export type AgentProvider = RunnerAgentProvider
export type ResolvedAgentRuntime = RunnerResolvedAgentRuntime
