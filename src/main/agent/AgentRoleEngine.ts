import {
  AgentRoleEngine as AgentRoleEngineCore,
  type AgentRoleToolBindings,
  type AgentSkillRepository,
} from '@velaros-ai/agent'

import { getToolCategoryId, getToolNamesForCategories } from '../tools/ToolCollections'

import { DesktopAgentRoleProvider } from './DesktopAgentRoles'

/**
 * Desktop 装配点提供的角色工具集绑定。
 *
 * 内核角色引擎只认 {@link AgentRoleToolBindings} 端口；这里把桌面内置工具集
 * （四页控制面工具名 + 类别映射）注入进去；工具名从动态类别目录读取，Host 不持有 Mod 工具。
 */
const desktopRoleToolBindings: AgentRoleToolBindings = {
  getToolCategoryId,
  getToolNamesForCategories,
  // Mod Surface 在 ExecutionRuntime 构造后、首次会话前装载。用 getter 从四个控制面类别现取，
  // 让 task:flag 等官方 Mod 工具进入默认会话，同时不把具体 Mod 身份硬编码回 Host。
  get conversationToolNames() {
    return getToolNamesForCategories(['agent-control', 'context', 'planning', 'interaction'])
  },
}

/**
 * Desktop 智能体角色解析引擎。
 *
 * 逻辑住在内核（@velaros-ai/agent 的 AgentRoleEngine），这里只做装配：
 * 用桌面工具集绑定构造内核引擎，保持既有 `new AgentRoleEngine(skillRepository)` 调用面不变。
 */
class AgentRoleEngine extends AgentRoleEngineCore {
  constructor(skillRepository: AgentSkillRepository) {
    super(
      skillRepository,
      desktopRoleToolBindings,
      new DesktopAgentRoleProvider(skillRepository, desktopRoleToolBindings)
    )
  }
}

export { AgentRoleEngine }
export type { AgentRoleResolution, ResolveAgentRoleOptions } from '@velaros-ai/agent'
