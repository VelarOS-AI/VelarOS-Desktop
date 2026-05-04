import type { AgentRoleDefinition, AgentRoleResolution } from '../roles/AgentRoleTypes'
import { AgentRolePolicy } from '../roles/AgentRolePolicy'
import type { AgentSkillRepository } from '../skills'
import { BuiltInPromptCatalog } from '../prompts'

class SingleModeAgentProfile {
  private readonly policy = new AgentRolePolicy()

  constructor(private readonly skillRepository: AgentSkillRepository) {}

  resolve(options: {
    browserModeActive: boolean
    knownToolNames: string[]
    hasWorkspaceRoot: boolean
    selectedSkillIds?: string[]
  }): AgentRoleResolution {
    const contract: AgentRoleDefinition = {
      id: 'single-model-agent',
      label: '直连代理',
      description: '直连代理模式下的统一全能力代理。',
      systemPrompt: BuiltInPromptCatalog.roles.singleMode,
      skillMarkdown: this.skillRepository.getSkillMarkdownForRole(
        'single-model-agent',
        options.selectedSkillIds
      ),
      toolNames: options.knownToolNames,
      workspacePolicy: 'ignore',
      allowedNextRoles: [],
      workflowTypes: ['system-task'],
      responsibilities: [
        '直接使用当前系统已开放的全部工具能力完成任务，不区分角色边界。',
        '进入 browser mode 后仍保留普通 workspace、system 和 browser 能力；按任务需要在项目工作区与当前网站私有工区之间切换。',
        '在无法执行时明确说明真实限制，并给出最直接的下一步方案。',
      ],
      expectedOutputKind: 'task-result',
      builtIn: false,
    }
    const allowedTools = this.policy.buildAllowedTools(contract, {
      browserModeActive: options.browserModeActive,
      hasWorkspaceRoot: options.hasWorkspaceRoot,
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
      routeNote: '直连代理模式：统一全能力代理',
      contract,
    }
  }
}

export { SingleModeAgentProfile }
