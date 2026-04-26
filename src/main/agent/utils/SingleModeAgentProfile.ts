import type { AgentRoleDefinition, AgentRoleResolution } from '../roles/AgentRoleTypes'
import { AgentRolePolicy } from '../roles/AgentRolePolicy'
import type { AgentSkillRepository } from '../skills'

class SingleModeAgentProfile {
  private readonly policy = new AgentRolePolicy()

  constructor(private readonly skillRepository: AgentSkillRepository) {}

  resolve(options: {
    browserModeActive: boolean
    knownToolNames: string[]
    hasWorkspaceRoot: boolean
  }): AgentRoleResolution {
    const contract: AgentRoleDefinition = {
      id: 'single-model-agent',
      label: '直连代理',
      description: '直连代理模式下的统一全能力代理。',
      systemPrompt: [
        '当前模式：直连代理模式。',
        '你直接承担全部已开放能力，不区分角色，也不要委派。',
        '浏览器页面能力和 session/项目工作区能力可以同时使用；普通 workspace 工具默认面向 session/项目，browser 工具面向当前网站。',
        '先判断现状，再主动选择工具或命令完成任务。',
        '如果能力或环境不足，不要空转；直接说明阻塞点并请求最小必要帮助。',
      ].join('\n'),
      skillMarkdown: this.skillRepository.getSkillMarkdownForRole('single-model-agent'),
      toolNames: options.knownToolNames,
      workspacePolicy: 'ignore',
      allowedNextRoles: [],
      workflowTypes: ['system-task'],
      responsibilities: [
        '直接使用当前系统已开放的全部工具能力完成任务，不区分角色边界。',
        '需要对比本地项目和目标网站时，同时使用 workspace 工具与 browser 工具，不要因为进入网站而放弃当前项目工作区。',
        '在无法执行时明确说明真实限制，并给出最直接的下一步方案。',
      ],
      expectedOutputKind: 'task-result',
      builtIn: false,
    }
    const allowedTools = [...options.knownToolNames]
    const enabledToolCategories = this.policy.getEnabledCategories(allowedTools)

    return {
      id: contract.id,
      label: contract.label,
      description: contract.description,
      workflowType: contract.workflowTypes[0],
      systemPrompt: contract.systemPrompt,
      skillMarkdown: contract.skillMarkdown,
      skillDescriptors: this.skillRepository.listSkillsForRole(contract.id),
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
