import {
  AgentRoleEngine as AgentRoleEngineCore,
  type AgentRoleToolBindings,
  type AgentSkillRepository,
} from '@velaros-ai/agent'

import {
  agentControlTools,
  contextControlTools,
  interactionTools,
  planningTools,
} from '../tools/collections/builtin/Collection'
import { getToolCategoryId, getToolNamesForCategories } from '../tools/ToolCollections'

import { DesktopAgentRoleProvider } from './DesktopAgentRoles'

/**
 * Desktop 装配点提供的角色工具集绑定。
 *
 * 内核角色引擎只认 {@link AgentRoleToolBindings} 端口；这里把桌面内置工具集
 * （四页控制面工具名 + 类别映射）注入进去，宿主专属工具族不外溢到内核。
 */
const desktopRoleToolBindings: AgentRoleToolBindings = {
  getToolCategoryId,
  getToolNamesForCategories,
  conversationToolNames: [
    ...Object.keys(agentControlTools),
    ...Object.keys(contextControlTools),
    ...Object.keys(planningTools),
    ...Object.keys(interactionTools),
  ],
}

/**
 * Desktop 智能体角色解析引擎。
 *
 * 逻辑住在内核（@velaros-ai/agent 的 AgentRoleEngine），这里只做装配：
 * 用桌面工具集绑定构造内核引擎，保持既有 `new AgentRoleEngine(skillRepository)` 调用面不变。
 */
class AgentRoleEngine extends AgentRoleEngineCore {
  constructor(skillRepository: AgentSkillRepository, isGameModActive: () => boolean = () => false) {
    super(
      skillRepository,
      desktopRoleToolBindings,
      new DesktopAgentRoleProvider(skillRepository, desktopRoleToolBindings, isGameModActive)
    )
  }
}

export { AgentRoleEngine }
export type { AgentRoleResolution, ResolveAgentRoleOptions } from '@velaros-ai/agent'
