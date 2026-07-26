import {
  type AgentSurfaceProfile as RunnerAgentSurfaceProfile,
  type DerivedAgentSurfaceRunPolicy as RunnerDerivedAgentSurfaceRunPolicy,
} from '@velaros-ai/agent-runtime'

import { DesktopAgentSurfaceProfileProvider } from './DesktopAgentRuntimePolicy'

/**
 * 迁移垫片：Agent Surface 配置与运行策略已入 `@velaros-ai/agent-runtime`（runner 单元，纯 core 依赖）。
 * 此处按旧路径以别名/绑定转发，供 chat/RunPlan 等既有消费点无改动引用。
 */
const DesktopAgentSurfaceProfiles = new DesktopAgentSurfaceProfileProvider()

export const AgentSurfaceRegistry = {
  resolve: DesktopAgentSurfaceProfiles.resolve.bind(DesktopAgentSurfaceProfiles),
  deriveRunPolicy: DesktopAgentSurfaceProfiles.deriveRunPolicy.bind(DesktopAgentSurfaceProfiles),
}
export type AgentSurfaceProfile = RunnerAgentSurfaceProfile
export type DerivedAgentSurfaceRunPolicy = RunnerDerivedAgentSurfaceRunPolicy
