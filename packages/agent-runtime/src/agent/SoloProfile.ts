import type { AgentRoleId, AgentSkillDescriptor } from '@velaros/core/types'

import type { AgentRoleToolCategoryResolver } from './RolePolicy'
import { AgentRolePolicy } from './RolePolicy'
import type { AgentRoleDefinition, AgentRoleResolution } from './RoleTypes'

interface SoloProfileSkillRepository {
  getSkillMarkdownForRole(roleId: AgentRoleId, selectedSkillIds?: string[]): string
  listSkillsForRole(roleId: AgentRoleId, selectedSkillIds?: string[]): AgentSkillDescriptor[]
}

class SoloProfile {
  private readonly policy: AgentRolePolicy

  constructor(
    private readonly skillRepository: SoloProfileSkillRepository,
    categoryResolver: AgentRoleToolCategoryResolver
  ) {
    this.policy = new AgentRolePolicy(categoryResolver)
  }

  public resolve(options: {
    browserModeActive: boolean
    knownToolNames: string[]
    hasWorkspaceRoot: boolean
    selectedSkillIds?: string[]
  }): AgentRoleResolution {
    const contract: AgentRoleDefinition = {
      id: 'solo-agent',
      label: 'Solo worker',
      description: 'Solo 模式下的统一全能力 worker。',
      systemPrompt: '',
      skillMarkdown: this.skillRepository.getSkillMarkdownForRole(
        'solo-agent',
        options.selectedSkillIds
      ),
      toolNames: options.knownToolNames,
      workspacePolicy: 'ignore',
      allowedNextRoles: [],
      workflowTypes: ['system-task'],
      responsibilities: [
        '直接使用当前系统已开放的全部工具能力完成任务，不区分 team 角色边界。',
        '进入 browser mode 后只保留 browser 与安全的 system 能力；项目工作区读写执行需要退出 browser mode 或交给项目线程。',
        '在无法执行时明确说明真实限制，并给出最直接的下一步方案。',
      ],
      expectedOutputKind: 'task-result',
      builtIn: false,
    }
    const hasWorkspaceRoot = options.hasWorkspaceRoot && !options.browserModeActive
    const allowedTools = this.policy.buildAllowedTools(contract, {
      browserModeActive: options.browserModeActive,
      hasWorkspaceRoot,
      knownToolNames: options.knownToolNames,
    })
    const enabledToolCategories = this.policy.getEnabledCategories(allowedTools)

    return {
      id: contract.id,
      label: contract.label,
      description: contract.description,
      workflowType: contract.workflowTypes[0],
      systemPrompt: contract.systemPrompt,
      skillMarkdown: contract.skillMarkdown,
      skillDescriptors: this.skillRepository.listSkillsForRole(
        contract.id,
        options.selectedSkillIds
      ),
      enabledToolCategories,
      allowedTools,
      usesCodingContext: false,
      nextAllowedRoles: [],
      routeNote: 'Solo 模式：统一全能力 worker',
      contract,
    }
  }
}

export { SoloProfile }
export { SoloProfile as SoloModeAgentProfile }
export type { SoloProfileSkillRepository }
