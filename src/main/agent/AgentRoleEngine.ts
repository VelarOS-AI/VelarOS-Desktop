import type { AgentRoleResolution, ResolveAgentRoleOptions } from '@velaros/agent-runtime'
import { AgentRolePolicy, AgentRoleRouter } from '@velaros/agent-runtime'

import { getToolCategoryId } from '../tools/ToolCollections'

import { AgentRoleRegistry } from './RoleRegistry'
import type { AgentSkillRepository } from './skills'

/**
 * 智能体角色解析引擎。
 *
 * 输入当前运行环境（是否有工作区、是否处于浏览器模式、用户选择的技能等），
 * 输出本轮智能体的角色、系统提示词、可用工具和工具分类。
 */
class AgentRoleEngine {
  /** 角色工具策略：按角色/环境过滤工具并判断是否需要代码上下文。 */
  private readonly policy = new AgentRolePolicy({ getToolCategoryId })
  /** 基于策略选择基础角色和工作流。 */
  private readonly router = new AgentRoleRouter(this.policy)

  /** 技能仓库会把内置角色技能和用户配置技能合并进角色提示词。 */
  constructor(private readonly skillRepository: AgentSkillRepository) {}

  /** 解析完整角色运行结果。 */
  public resolve(options: ResolveAgentRoleOptions): AgentRoleResolution {
    // 注册表每次基于 selectedSkillIds 构建，保证技能开关实时生效。
    const registry = new AgentRoleRegistry(
      this.skillRepository,
      options.selectedSkillIds,
      options.promptFeatures,
      options.activeWorkspaceSpace
    )
    const roleMap = registry.buildRoleMap()
    // 路由器先选出基础角色；策略再按浏览器/工作区环境收窄工具面。
    const routedRole = this.router.resolveBaseRole(roleMap, options)
    const role = routedRole.role

    const allowedTools = this.policy.buildAllowedTools(role, {
      browserModeActive: options.browserModeActive,
      hasWorkspaceRoot: options.hasWorkspaceRoot,
      knownToolNames: options.knownToolNames,
    })
    const enabledToolCategories = this.policy.getEnabledCategories(allowedTools)
    const nextAllowedRoles = role.allowedNextRoles ?? []

    // 角色解析结果是智能体宿主/提示词/工具上下文共用的快照。
    return {
      id: role.id,
      label: role.label,
      description: role.description,
      workflowType: routedRole.workflowType,
      skillMarkdown: role.skillMarkdown,
      skillDescriptors: this.skillRepository.listSkillsForRole(
        role.id,
        options.selectedSkillIds,
        options.activeWorkspaceSpace,
        undefined,
        options.promptFeatures
      ),
      // 多角色路径暂不接技能工具门控（主 surface 统一走 primary-agent）。
      selectedSkillAllowedTools: null,
      activeWorkspaceSpace: options.activeWorkspaceSpace,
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
