import type { AgentRunner as RunnerAgentRunner } from '@velaros-ai/agent'

import type { ToolContext } from '../tools/ToolTypes'

import type { DesktopAgentRunnerConfig } from './DesktopAgentConfig'

/**
 * 迁移垫片：主 Agent 运行器族已入 `@velaros-ai/agent` 包内的 `agent/runner`。
 * 此处把泛型运行器绑定到 Desktop 具体 `ToolContext`，供 Host 与官方 Mod 通过公共类型端口复用；
 * 装配与运行时注入仍由 `execution/Runtime.ts` 唯一负责。
 */
export type AgentRunner = RunnerAgentRunner<ToolContext>
export type { DesktopAgentRunnerConfig as AgentRunnerConfig }
