import type { AgentEngineId, AppResourcePluginId } from '@velaros/ipc'
import { AppError } from '@velaros-ai/core/error'

export interface AgentEnginePluginContribution {
  readonly pluginId: AppResourcePluginId
  readonly engineId: AgentEngineId
  readonly displayName: string
}

/**
 * 重型运行时插件向开发引擎宿主注册的唯一映射。
 *
 * 引擎空间是宿主持久化模型；具体可创建入口只来自当前已安装并启用的插件。网页会话桥不在这里，
 * 因为它提供的是网页会话连接，不是 Codex 执行引擎。
 */
export const AgentEnginePluginContributions = Object.freeze([
  { pluginId: 'claude-agent', engineId: 'claude-code', displayName: 'Claude' },
  { pluginId: 'codex-agent', engineId: 'codex', displayName: 'ChatGPT' },
] as const satisfies readonly AgentEnginePluginContribution[])

export function getAgentEnginePluginId(engineId: AgentEngineId): AppResourcePluginId {
  const contribution = findAgentEnginePluginContribution(engineId)
  if (!contribution) throw new AppError('INVARIANT', `未注册的开发引擎：${engineId}`)
  return contribution.pluginId
}

export function findAgentEnginePluginContribution(
  engineId: string
): AgentEnginePluginContribution | undefined {
  return AgentEnginePluginContributions.find((entry) => entry.engineId === engineId)
}

export function listAvailableAgentEnginePluginContributions(
  availablePluginIds: ReadonlySet<AppResourcePluginId>
): readonly AgentEnginePluginContribution[] {
  return AgentEnginePluginContributions.filter((entry) => availablePluginIds.has(entry.pluginId))
}
