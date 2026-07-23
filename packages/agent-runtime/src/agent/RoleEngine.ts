import type { AgentSkillRepository } from '../skills'

import { AgentRolePolicy } from './RolePolicy'
import { AgentRoleRegistry, type AgentRoleToolBindings } from './RoleRegistry'
import { AgentRoleRouter } from './RoleRouter'
import type { AgentRoleResolution, ResolveAgentRoleOptions } from './RoleTypes'

/**
 * 智能体角色解析引擎。
 *
 * 输入当前运行环境（是否有工作区、是否处于浏览器模式、用户选择的技能等），
 * 输出本轮智能体的角色、系统提示词、可用工具和工具分类。
 *
 * 工具集合经 {@link AgentRoleToolBindings} 端口注入——内核不硬依赖任何具体工具库，
 * 宿主在装配点提供内置工具集与分类映射。
 */
class AgentRoleEngine {
  /** 角色工具策略：按角色/环境过滤工具并判断是否需要代码上下文。 */
  private readonly policy: AgentRolePolicy
  /** 基于策略选择基础角色和工作流。 */
  private readonly router: AgentRoleRouter

  constructor(
    /** 技能仓库会把内置角色技能和用户配置技能合并进角色提示词。 */
    private readonly skillRepository: AgentSkillRepository,
    /** 角色工具集绑定（宿主注入）。 */
    private readonly toolBindings: AgentRoleToolBindings
  ) {
    this.policy = new AgentRolePolicy({
      getToolCategoryId: this.toolBindings.getToolCategoryId,
    })
    this.router = new AgentRoleRouter(this.policy)
  }

  /** 解析完整角色运行结果。 */
  public resolve(options: ResolveAgentRoleOptions): AgentRoleResolution {
    // 注册表每次基于 selectedSkillIds 构建，保证技能开关实时生效。
    const registry = new AgentRoleRegistry(
      this.toolBindings,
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
