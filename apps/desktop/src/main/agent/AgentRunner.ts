import type { AgentRunner as RunnerAgentRunner } from '@velaros-ai/agent-runtime'

import type { ToolContext } from '../tools/ToolTypes'

import type { DesktopAgentRunnerConfig } from './DesktopAgentConfig'

/**
 * 迁移垫片：主 Agent 运行器族已入 `@velaros-ai/agent-runtime`（packages/agent-runtime/src/agent/runner）。
 * 此处把泛型运行器绑定到 Desktop 具体 `ToolContext`，供既有消费点（SubAgentDispatcher / scheduler /
 * FlaggedTaskService / PetButler）无改动继续按旧路径引用。装配与端口注入见 execution/Runtime.ts。
 */
export type AgentRunner = RunnerAgentRunner<ToolContext>
export type { DesktopAgentRunnerConfig as AgentRunnerConfig }
