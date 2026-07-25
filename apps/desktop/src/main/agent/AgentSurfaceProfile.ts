import {
  type AgentSurfaceProfile as RunnerAgentSurfaceProfile,
  AgentSurfaceRegistry as RunnerAgentSurfaceRegistry,
  type DerivedAgentSurfaceRunPolicy as RunnerDerivedAgentSurfaceRunPolicy,
} from '@velaros-ai/agent-runtime'

/**
 * 迁移垫片：Agent Surface 配置与运行策略已入 `@velaros-ai/agent-runtime`（runner 单元，纯 core 依赖）。
 * 此处按旧路径以别名/绑定转发，供 chat/RunPlan 等既有消费点无改动引用。
 */
export const AgentSurfaceRegistry = RunnerAgentSurfaceRegistry
export type AgentSurfaceProfile = RunnerAgentSurfaceProfile
export type DerivedAgentSurfaceRunPolicy = RunnerDerivedAgentSurfaceRunPolicy
