import type { AgentRoleResolution, ResolveAgentRoleOptions } from '@velaros/agent-runtime'
import { AgentRolePolicy, AgentRoleRouter } from '@velaros/agent-runtime'

import { getToolCategoryId } from '../tools/ToolCollections'

import { AgentRoleRegistry } from './RoleRegistry'
import type { AgentSkillRepository } from './skills'

/**
 * Agent 角色解析引擎。
 *
 * 输入当前运行环境（是否有工作区、是否处于浏览器模式、用户选择的技能等），
 * 输出本轮 Agent 的角色、系统提示词、可用工具和工具分类。
 */
class AgentRoleEngine {
  /** 角色工具策略：按角色/环境过滤工具并判断是否需要代码上下文。 */
  private readonly policy = new AgentRolePolicy({ getToolCategoryId })
  /** 基于策略选择基础角色和 workflow。 */
  private readonly router = new AgentRoleRouter(this.policy)

  /** 技能仓库会把内置角色技能和用户配置技能合并进角色提示词。 */
  constructor(private readonly skillRepository: AgentSkillRepository) {}

  /** 解析完整角色运行结果。 */
  public resolve(options: ResolveAgentRoleOptions): AgentRoleResolution {
    // Registry 每次基于 selectedSkillIds 构建，保证技能开关实时生效。
    const registry = new AgentRoleRegistry(this.skillRepository, options.selectedSkillIds)
    const roleMap = registry.buildRoleMap()
    // Router 先选出基础角色；后续 policy 再基于环境收窄工具。
    const routedRole = this.router.resolveBaseRole(roleMap, options)
    const role = routedRole.role
    
    // allowedTools 是模型本轮最终可能看到的工具名集合。
    const allowedTools = this.policy.buildAllowedTools(role, {
      browserModeActive: options.browserModeActive,
      hasWorkspaceRoot: options.hasWorkspaceRoot,
      knownToolNames: options.knownToolNames,
    })
    const enabledToolCategories = this.policy.getEnabledCategories(allowedTools)
    const nextAllowedRoles = role.allowedNextRoles ?? []

    // Resolution 是 AgentRunner/Prompt/ToolContext 共用的角色快照。
    return {
      id: role.id,
      label: role.label,
      description: role.description,
      workflowType: routedRole.workflowType,
      systemPrompt: role.systemPrompt,
      skillMarkdown: role.skillMarkdown,
      skillDescriptors: this.skillRepository.listSkillsForRole(role.id, options.selectedSkillIds),
      enabledToolCategories,
      allowedTools,
      nextAllowedRoles,
      routeNote: routedRole.routeNote,
      contract: role,
      usesCodingContext: this.policy.usesCodingContext(
        role.id,
        enabledToolCategories,
        options.hasWorkspaceRoot,
        options.browserModeActive
      ),
    }
  }
}

export { AgentRoleEngine }
export type { AgentRoleResolution, ResolveAgentRoleOptions }
