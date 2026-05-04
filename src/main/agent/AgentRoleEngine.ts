import { AgentRolePolicy } from './roles/AgentRolePolicy'
import { AgentRoleRegistry } from './roles/AgentRoleRegistry'
import { AgentRoleRouter } from './roles/AgentRoleRouter'
import type { AgentRoleResolution, ResolveAgentRoleOptions } from './roles/AgentRoleTypes'
import type { AgentSkillRepository } from './skills'

class AgentRoleEngine {
  private readonly policy = new AgentRolePolicy()
  private readonly router = new AgentRoleRouter(this.policy)

  constructor(private readonly skillRepository: AgentSkillRepository) {}

  resolve(options: ResolveAgentRoleOptions): AgentRoleResolution {
    const registry = new AgentRoleRegistry(this.skillRepository, options.selectedSkillIds)
    const roleMap = registry.buildRoleMap()
    const routedRole = this.router.resolveBaseRole(roleMap, options)
    const role = routedRole.role
    const rawAllowedTools = this.policy.buildAllowedTools(role, {
      browserModeActive: options.browserModeActive,
      hasWorkspaceRoot: options.hasWorkspaceRoot,
      knownToolNames: options.knownToolNames,
    })
    const allowedTools = rawAllowedTools
    const enabledToolCategories = this.policy.getEnabledCategories(allowedTools)
    const nextAllowedRoles = role.allowedNextRoles ?? []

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
        options.browserModeActive,
      ),
    }
  }
}

export { AgentRoleEngine }
export type { AgentRoleResolution, ResolveAgentRoleOptions }
